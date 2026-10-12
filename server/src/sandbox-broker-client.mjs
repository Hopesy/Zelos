import { request } from 'node:http';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';

/** Optional transport only. Configuration errors and broken connections never
 * fall back to the application's Docker socket or replay a submitted task. */
export class SandboxBrokerClient {
  constructor(socketPath, token) {
    if (!socketPath || typeof token !== 'string' || token.length < 32 || /[\r\n]/.test(token)) throw Error('独立执行服务的连接配置不完整');
    this.socketPath = socketPath; this.token = token;
  }
  options(method, path) {
    return { socketPath: this.socketPath, method, path, agent: false, headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/x-ndjson' } };
  }
  async status() {
    return new Promise((done, reject) => {
      const req = request(this.options('GET', '/v1/status'), res => {
        let text = '';
        res.setEncoding('utf8'); res.on('data', part => { text += part; if (text.length > 8192) req.destroy(Error('执行服务状态响应无效')); });
        res.on('error', reject);
        res.on('end', () => { try { const value = JSON.parse(text); if (res.statusCode !== 200 || value.protocol !== 1 || typeof value.available !== 'boolean') throw Error('独立执行服务拒绝连接或协议不兼容'); done(value); } catch (error) { reject(error); } });
      });
      req.setTimeout(5000, () => req.destroy(Error('独立执行服务连接超时'))); req.on('error', reject); req.end();
    });
  }
  spawn() {
    const process = new EventEmitter(), stdout = new PassThrough(), stderr = new PassThrough();
    let response, settled = false, cancelled = false, cleanupTimer, complete, failCleanup;
    const closed = new Promise((done, reject) => { complete = done; failCleanup = reject; });
    void closed.catch(() => {});
    const finish = (error, code = 0, notStarted = false) => {
      if (settled) return; settled = true; clearTimeout(connectTimer); clearTimeout(cleanupTimer);
      if (error) process.emit('error', error);
      if (!stdout.destroyed) stdout.end(); if (!stderr.destroyed) stderr.end();
      req.destroy(); error && !notStarted ? failCleanup(error) : complete(); process.emit('close', error ? 1 : code);
    };
    const req = request(this.options('POST', '/v1/run'), res => {
      response = res; clearTimeout(connectTimer);
      if (res.statusCode !== 200) {
        let errorText = '';
        res.setEncoding('utf8'); res.on('data', part => { errorText = (errorText + part).slice(0, 8192); });
        res.on('end', () => { let message = '独立执行服务拒绝执行'; try { message = JSON.parse(errorText).error || message; } catch {} finish(Error(message), 0, true); });
      } else {
        // Continue draining during cancellation: the service acknowledges only
        // after container removal, even when the consumer closed stdout.
        res.on('data', part => { if (!stdout.destroyed && !stdout.write(part)) res.pause(); });
        stdout.on('drain', () => res.resume()); stdout.on('close', () => res.resume());
        res.on('end', () => finish(res.trailers['zelos-sandbox-cleanup'] === 'confirmed' ? undefined : Error('独立执行服务未确认容器回收')));
      }
      res.on('error', () => finish(Error('独立执行服务连接中断，未重放任务')));
    });
    const connectTimer = setTimeout(() => req.destroy(Error('独立执行服务连接超时')), 10000);
    req.on('error', () => finish(Error('无法连接独立执行服务，未切换执行方式')));
    const stdin = new Writable({ write(chunk, _encoding, callback) { if (settled) callback(Error('执行输入已关闭')); else req.write(chunk, callback); } });
    // Destruction of the local input is separate from transport cancellation.
    // Sending a cancel frame lets the service confirm cleanup before we close.
    const dispose = () => {
      if (!settled && !cancelled) {
        cancelled = true;
        req.write(JSON.stringify({ type: 'cancel' }) + '\n', error => { if (error) finish(Error('执行取消连接中断')); });
        response?.resume();
        cleanupTimer = setTimeout(() => finish(Error('独立执行服务尚未确认回收，请检查执行服务')), 45000);
      }
      return closed;
    };
    return Object.assign(process, { stdin, stdout, stderr, kill: () => { void dispose().catch(() => {}); }, dispose });
  }
}
