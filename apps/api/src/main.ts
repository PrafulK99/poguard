import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.ts';
import { connect, requireUtc } from './database.ts';
import { chooseLlm } from './llm/choose-provider.ts';
import { readSeedData } from './seed/seed-data.ts';
import { readSettings } from './settings.ts';

const settings = readSettings(process.env);
const llm = chooseLlm(process.env, readSeedData().emails, (details) => Logger.warn(details, 'Groq'));
const db = connect(process.env['DATABASE_URL'], process.env['DATABASE_CA_CERT']);
await requireUtc(db);
const app = await NestFactory.create(AppModule.with({ db, llm, settings }));
app.enableShutdownHooks();
await app.listen(Number(process.env['PORT'] ?? 3000));
Logger.log(`LLM provider: ${llm.live === null ? 'fake' : 'groq'}`, 'POGuard');
