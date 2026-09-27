import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
test(
  "team invitations, shared resource roles and revocation",
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "zelos-teams-"));
    Object.assign(process.env, {
      DATA_DIR: dir,
      DATABASE_URL: "",
      NODE_ENV: "test",
      ALLOW_REGISTRATION: "true",
      AGENT_MODEL: "",
      AGENT_API_KEY: "",
    });
    const { createApp } = await import("../dist/app.js"),
      { Database } = await import("../dist/database.js"),
      { Config } = await import("../dist/config.js"),
      { FilesService } = await import("../dist/files.js"),
      { TasksService } = await import("../dist/tasks.js");
    const app = await createApp(true),
      server = app.getHttpAdapter().getInstance(),
      db = app.get(Database);
    const call = async (user, method, path, body) => {
      const response = await server.inject({
        method,
        url: "/api" + path,
        payload: body,
        headers: user ? { cookie: user.cookie } : {},
      });
      return {
        status: response.statusCode,
        data: response.json(),
        cookie: response.cookies.map((c) => c.name + "=" + c.value).join("; "),
      };
    };
    const users = [];
    for (const name of ["owner", "member", "viewer"])
      users.push(
        await call(null, "POST", "/auth/register", {
          email: name + "@teams.test",
          password: "Team-test-only-2026",
          name,
        }),
      );
    const [owner, member, viewer] = users;
    let team, project, file, task;
    try {
      await t.test(
        "invites are email-bound, expiring, single-use and revocable",
        async () => {
          team = (await call(owner, "POST", "/teams", { name: "研发协作" }))
            .data;
          let invitation = (
            await call(owner, "POST", `/teams/${team.id}/invites`, {
              email: "member@teams.test",
              role: "member",
            })
          ).data;
          assert.equal(
            (
              await call(viewer, "POST", "/teams/accept", {
                token: invitation.token,
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await call(member, "POST", "/teams/accept", {
                token: invitation.token,
              })
            ).status,
            201,
          );
          assert.equal(
            (
              await call(member, "POST", "/teams/accept", {
                token: invitation.token,
              })
            ).status,
            400,
          );
          invitation = (
            await call(owner, "POST", `/teams/${team.id}/invites`, {
              email: "viewer@teams.test",
              role: "viewer",
            })
          ).data;
          const detail = (await call(owner, "GET", "/teams/" + team.id)).data;
          assert.ok(!JSON.stringify(detail).includes(invitation.token));
          await call(
            owner,
            "DELETE",
            `/teams/${team.id}/invites/${detail.invites[0].id}`,
          );
          assert.equal(
            (
              await call(viewer, "POST", "/teams/accept", {
                token: invitation.token,
              })
            ).status,
            400,
          );
          invitation = (
            await call(owner, "POST", `/teams/${team.id}/invites`, {
              email: "viewer@teams.test",
              role: "viewer",
            })
          ).data;
          assert.equal(
            (
              await call(viewer, "POST", "/teams/accept", {
                token: invitation.token,
              })
            ).status,
            201,
          );
          assert.equal(
            (
              await call(member, "POST", `/teams/${team.id}/invites`, {
                email: "other@teams.test",
              })
            ).status,
            403,
          );
        },
      );
      await t.test(
        "shared projects grant read/editor roles without exposing private resources",
        async () => {
          const privateProject = (
            await call(owner, "POST", "/projects", { title: "私有" })
          ).data;
          assert.equal(
            (await call(member, "GET", "/projects/" + privateProject.id))
              .status,
            404,
          );
          project = (
            await call(owner, "POST", "/projects", {
              title: "共享项目",
              teamId: team.id,
            })
          ).data;
          assert.equal(
            (await call(member, "GET", "/projects/" + project.id)).data.role,
            "member",
          );
          assert.equal(
            (
              await call(member, "PATCH", "/projects/" + project.id, {
                title: "成员编辑",
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await call(viewer, "PATCH", "/projects/" + project.id, {
                title: "越权",
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await call(member, "PATCH", "/projects/" + project.id, {
                teamId: null,
              })
            ).status,
            403,
          );
          file = await app
            .get(FilesService)
            .put(owner.data.id, "shared.txt", Buffer.from("Team evidence"), {
              projectId: project.id,
            });
          assert.equal(
            (await call(viewer, "GET", "/files/" + file.id + "/content")).data
              .content,
            "Team evidence",
          );
          assert.equal(
            (await call(viewer, "DELETE", "/files/" + file.id)).status,
            403,
          );
          assert.equal(
            (
              await call(viewer, "POST", "/documents", {
                name: "no",
                projectId: project.id,
              })
            ).status,
            403,
          );
          assert.ok(
            (await call(member, "GET", "/files")).data.some(
              (f) => f.id === file.id,
            ),
          );
        },
      );
      await t.test(
        "closed registration permits only a valid email-bound team invitation",
        async () => {
          app.get(Config).registration = false;
          try {
            const invitation = (
              await call(owner, "POST", `/teams/${team.id}/invites`, {
                email: "new@teams.test",
                role: "viewer",
              })
            ).data;
            const values = {
              email: "new@teams.test",
              password: "Invited-test-only-2026",
              name: "Invited",
            };
            assert.equal(
              (await call(null, "POST", "/auth/register", values)).status,
              403,
            );
            assert.equal(
              (
                await call(null, "POST", "/auth/register", {
                  ...values,
                  email: "wrong@teams.test",
                  inviteToken: invitation.token,
                })
              ).status,
              400,
            );
            const registered = await call(null, "POST", "/auth/register", {
              ...values,
              inviteToken: invitation.token,
            });
            assert.equal(
              registered.status,
              201,
              JSON.stringify(registered.data),
            );
            assert.equal(
              (await call(registered, "GET", "/teams/" + team.id)).data.role,
              "viewer",
            );
            assert.equal(
              (
                await call(null, "POST", "/auth/register", {
                  ...values,
                  inviteToken: invitation.token,
                })
              ).status,
              400,
            );
          } finally {
            app.get(Config).registration = true;
          }
        },
      );
      await t.test(
        "team task history is readable while followup/cancel remain author-only",
        async () => {
          task = await app
            .get(TasksService)
            .create(
              owner.data.id,
              { projectId: project.id, prompt: "Team history" },
              true,
            );
          const detail = await call(member, "GET", "/tasks/" + task.id);
          assert.equal(detail.status, 200, JSON.stringify(detail.data));
          assert.equal(detail.data.readOnly, true);
          assert.equal(
            (await call(member, "POST", "/tasks/" + task.id + "/cancel", {}))
              .status,
            403,
          );
          assert.ok(
            (await call(viewer, "GET", "/tasks")).data.some(
              (row) => row.id === task.id,
            ),
          );
          await assert.rejects(
            app
              .get(TasksService)
              .create(
                viewer.data.id,
                { projectId: project.id, prompt: "no" },
                true,
              ),
            /只读/,
          );
        },
      );
      await t.test(
        "ownership transfer and membership removal revoke every shared resource",
        async () => {
          assert.equal(
            (
              await call(
                owner,
                "DELETE",
                `/teams/${team.id}/members/${owner.data.id}`,
              )
            ).status,
            400,
          );
          assert.equal(
            (
              await call(owner, "POST", `/teams/${team.id}/transfer`, {
                userId: member.data.id,
              })
            ).status,
            201,
          );
          assert.equal(
            (
              await call(
                owner,
                "PATCH",
                `/teams/${team.id}/members/${viewer.data.id}`,
                { role: "admin" },
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await call(
                member,
                "DELETE",
                `/teams/${team.id}/members/${owner.data.id}`,
              )
            ).status,
            200,
          );
          for (const url of [
            "/projects/" + project.id,
            "/files/" + file.id + "/content",
            "/tasks/" + task.id,
          ])
            assert.equal((await call(owner, "GET", url)).status, 404, url);
          assert.ok(
            !(await call(owner, "GET", "/files")).data.some(
              (f) => f.id === file.id,
            ),
          );
          assert.equal(
            (await call(member, "DELETE", "/teams/" + team.id)).status,
            400,
          );
          assert.ok((await call(member, "GET", "/audit")).data.length > 0);
        },
      );
      await t.test(
        "optimistic versions prevent stale project overwrites",
        async () => {
          const current = (await call(member, "GET", "/projects/" + project.id))
            .data;
          assert.equal(
            (
              await call(member, "PATCH", "/projects/" + project.id, {
                description: "First change",
                version: current.version,
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await call(member, "PATCH", "/projects/" + project.id, {
                description: "Stale change",
                version: current.version,
              })
            ).status,
            409,
          );
          assert.equal(
            (await call(member, "GET", "/projects/" + project.id)).data
              .description,
            "First change",
          );
        },
      );
      await t.test(
        "monthly quota is atomic, idempotent and independent of task deletion",
        async () => {
          process.env.MONTHLY_TASK_LIMIT = "1";
          try {
            const value = {
              prompt: "Quota sample",
              idempotencyKey: "quota-one",
            };
            const first = await app
                .get(TasksService)
                .create(viewer.data.id, value, true),
              again = await app
                .get(TasksService)
                .create(viewer.data.id, value, true);
            assert.equal(first.id, again.id);
            await assert.rejects(
              app
                .get(TasksService)
                .create(viewer.data.id, { prompt: "Over quota" }, true),
              /额度/,
            );
            let usage = (await call(viewer, "GET", "/usage")).data;
            assert.equal(usage.tasks, 1);
            await db.query("DELETE FROM tasks WHERE id=$1", [first.id]);
            usage = (await call(viewer, "GET", "/usage")).data;
            assert.equal(usage.tasks, 1);
            assert.ok(!JSON.stringify(usage).includes("password"));
          } finally {
            delete process.env.MONTHLY_TASK_LIMIT;
          }
        },
      );
    } finally {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
