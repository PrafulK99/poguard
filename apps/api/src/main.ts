import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.ts';
import { connect } from './database.ts';
import { sampleProvider } from './llm/sample-provider.ts';
import { readSeedData } from './seed/seed-data.ts';

const app = await NestFactory.create(
  AppModule.with({ db: connect(process.env['DATABASE_URL']), provider: sampleProvider(readSeedData().emails) }),
);
app.enableShutdownHooks();
await app.listen(Number(process.env['PORT'] ?? 3000));
