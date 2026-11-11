import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { StorageWriteError } from './storage-errors.mjs';

@Catch(StorageWriteError)
export class StorageErrorsFilter implements ExceptionFilter {
  catch(error: StorageWriteError, host: ArgumentsHost) {
    host.switchToHttp().getResponse().status(507).send({ statusCode: 507, code: error.code,
      message: error.message, retryable: error.retryable, details: error.details });
  }
}
