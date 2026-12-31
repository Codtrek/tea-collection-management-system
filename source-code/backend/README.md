<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Local development setup

**Requirements**
- **Node.js** and npm.
- **PostgreSQL**: a local dev database on port **5433** (e.g. a private cluster such as `~/tea-pg-dev`).
- **Redis**: required. Login and registration are rate-limited through Redis (`REDIS_URL`, e.g. `redis://localhost:6379`). Without it, login fails with HTTP 500.

**Ports**

> Local DB = 5433. Never forward a tunnel to 5432/5433; use 15432.

An ssh tunnel on 5432/5433 makes the hosted database answer on `localhost`, where it can be mistaken for the local one. To pin the local database, use `?host=::1`, as in `DATABASE_URL=postgresql://tea@localhost:5433/tea_dev?host=::1`.

**`.env`** (backend): `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `REDIS_URL`, `PORT`.

**A fresh database**

```bash
createdb -h localhost -p 5433 tea_dev
npm run migration:run   # dev's Baseline + every migration in src/migrations/
npm run seed            # staff, estates, deliveries, settlements …
npm run seed:holidays   # Sri Lanka's 2026 Poya and public holidays, from a saved file (no internet)
npm run seed:demo       # optional: a few months of realistic demo data (needs seed:holidays)
```

**Demo** — one command rebuilds the separate demo database `tea_demo` from nothing (drop, create, then the six steps `migration:run → seed → seed:holidays → seed:demo → seed:demo:today → seed:demo:settle`; the last one processes the August–October 2026 settlements with their owners' bank files and leaves November to do live). Run it before every practice and before a real presentation:

```bash
DEMO_DATABASE_URL="postgresql://tea@localhost:5433/tea_demo?host=::1" npm run demo:rebuild
```

It only ever rebuilds `tea_demo` and takes no options. Without `DEMO_DATABASE_URL` it uses `DATABASE_URL` with the name swapped for `tea_demo`. It refuses any other database name, a host that isn't this machine, port 15432, and a server that answers from elsewhere (an ssh tunnel). The demo data includes clearly fake bank details (`DEMO BANK`), a monthly transport charge from August 2026 and the bank-file start month. To run the backend on it without changing `.env`, put `DATABASE_URL` and `DATABASE_URL_DIRECT` for `tea_demo` on the command line. Once the app has been used on the demo (a settlement prepared, payroll processed), `seed:demo:reset` refuses on purpose: rebuild instead.

Both seeds refuse any database that isn't on this machine: they check the URL and the server's own address (`src/local-db-guard.ts`). Never run migrations or seeds against the hosted database; the team's pipeline does that.

**Schema changes** go in a new migration class in `src/migrations/`. The entities must mirror the database exactly: `npm run migration:generate -- src/migrations/Check --dryrun` against a freshly migrated database must report no changes. The PR pipeline checks for schema drift.

**Linting:** don't run `npm run lint` here. It runs `eslint --fix` over every file. Lint the files you changed with `npx eslint <files>`.

**Platform jobs** (adding a factory, opening / closing one, releasing a phone number or NIC; `docs/specs/Multi-Factory-Addendum.md` §2): run them by hand in the backend container, `docker exec -it -e BREAK_GLASS=1 <backend-container> npm run platform -- <command> …`; `npm run platform -- help` lists the commands. Like `admin:recover`, the script is compiled (`npm run build` first when running locally), refuses without `BREAK_GLASS=1`, inside CI or without a terminal, and asks you to re-type what each write acts on. Never run it from a pipeline, or from a laptop against the hosted database. Locally, try it on a throwaway copy of `tea_dev`.

**Estate–factory links** (`docs/specs/Multi-Factory-Addendum.md` §4): owners ask per estate in the app; the factory's Officer or Manager decides in the portal (`estateMemberships`). Migration 1794400031000 backfills every routed estate as a link (active → approved, inactive → suspended); `source-code/database/checks/estate-memberships-backfill.sql` is the read-only check to run on a copy before and after it. `npm run seed` links the seeded estates and opens factory 1 to new suppliers.

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
