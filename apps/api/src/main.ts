import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.ts';
import { connect } from './database.ts';
import { chooseLlm } from './llm/choose-provider.ts';
import { sampleProvider } from './llm/sample-provider.ts';
import { readSeedData } from './seed/seed-data.ts';

const llm = chooseLlm(process.env, () => sampleProvider(readSeedData().emails));
const app = await NestFactory.create(
  AppModule.with({
    db: connect(process.env['DATABASE_URL']),
    llm,
    secureCookie: process.env['NODE_ENV'] === 'production',
  }),
);
app.enableShutdownHooks();
await app.listen(Number(process.env['PORT'] ?? 3000));
Logger.log(`LLM provider: ${llm.name}`, 'POGuard');
