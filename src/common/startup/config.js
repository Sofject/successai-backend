import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../../');

const configuredEnvPath = process.env.APP_ENV_FILE;
const fallbackEnvCandidates = [
  path.join(repoRoot, '.env'),
  path.join(repoRoot, 'src', '.env'),
];
const fallbackEnvPath = fallbackEnvCandidates.find((candidate) => fs.existsSync(candidate));
const envPathToLoad =
  configuredEnvPath && fs.existsSync(configuredEnvPath)
    ? configuredEnvPath
    : fallbackEnvPath;

const shouldOverrideExistingEnv =
  (process.env.DOTENV_OVERRIDE_EXISTING_ENV || 'false').toLowerCase() === 'true';

dotenv.config({ path: envPathToLoad, override: shouldOverrideExistingEnv });
