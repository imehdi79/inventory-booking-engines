import { createConfig } from '@repo/config/eslint';

export default createConfig({ tsconfigRootDir: import.meta.dirname, react: true });
