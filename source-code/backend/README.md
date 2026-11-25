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
For password-reset OTPs, set `OTP_EXPIRY_SECONDS` (default `300`) and preferably a dedicated
`OTP_HASH_SECRET` (falls back to `JWT_SECRET`). In development, set
`OTP_LOG_TO_CONSOLE=true` to print the generated OTP to the backend terminal; this is ignored in
production. Production SMS delivery uses `OTP_SMS_ENDPOINT` and `OTP_SMS_API_KEY`, with optional
`OTP_SMS_SENDER_ID`. The configured endpoint receives an authenticated JSON POST with `to`,
`message`, and optional `senderId`; production endpoints must use HTTPS.

**A fresh database**

```bash
createdb -h localhost -p 5433 tea_dev
npm run migration:run   # dev's Baseline + every migration in src/migrations/
npm run seed            # staff, estates, deliveries, settlements …
npm run seed:demo       # optional: a few months of realistic demo data
```

Both seeds refuse any database that isn't on this machine: they check the URL and the server's own address (`src/local-db-guard.ts`). Never run migrations or seeds against the hosted database; the team's pipeline does that.

**Schema changes** go in a new migration class in `src/migrations/`. The entities must mirror the database exactly: `npm run migration:generate -- src/migrations/Check --dryrun` against a freshly migrated database must report no changes. The PR pipeline checks for schema drift.

### Request a password-reset OTP

After running migrations, start the backend with the development settings above and call:
Replace the sample phone with one belonging to an active estate owner, estate manager, or
collection agent; factory-side accounts are not eligible.

```bash
curl -X POST http://localhost:3000/auth/forgot-password/request-otp \
  -H "Content-Type: application/json" \
  -d "{\"phone\":\"0771234567\"}"
```

Eligible active estate-owner, estate-manager, and collection-agent accounts receive a
`PASSWORD_RESET` code. The API response never includes the OTP; in local development it appears
only in the backend terminal when `OTP_LOG_TO_CONSOLE=true`. The request is limited by the auth
throttle. OTP verification and password resetting are not implemented by this endpoint.

**Linting:** don't run `npm run lint` here. It runs `eslint --fix` over every file. Lint the files you changed with `npx eslint <files>`.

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
