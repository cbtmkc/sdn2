import dotenv from 'dotenv';
import { createExpressApp } from '../src/app.ts';

dotenv.config();

const app = createExpressApp();

export default app;
