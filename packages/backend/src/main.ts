import './infrastructure/observability/error-frames.js';
import 'reflect-metadata';
import { bootstrapApi } from './bootstrap/api-bootstrap.js';
import { productionApiDeps } from './bootstrap/production-deps.js';

bootstrapApi(productionApiDeps()).catch((err: unknown) => {
  console.error('API bootstrap failed', err);
  process.exit(1);
});
