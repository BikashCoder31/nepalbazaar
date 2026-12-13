import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

/** Self-contained operator artifact: no source tree, TypeScript loader or package install on the host. */
export async function buildHostedSecurityCli(standalone) {
  await build({
    entryPoints: {
      'hosted-security': fileURLToPath(new URL('./deployment/provision-hosted-security.mts', import.meta.url)),
      'check-order-settings': fileURLToPath(new URL('./deployment/check-order-settings.mts', import.meta.url)),
      'run-order-automation': fileURLToPath(new URL('./run-order-automation.mjs', import.meta.url)),
    },
    // A bundled helper shares import.meta.url with the entry point. Only run the requested CLI.
    define: { 'import.meta.hastabazaarOperatorBundle': 'true' },
    outdir: standalone,
    outExtension: { '.js': '.mjs' },
    tsconfig: fileURLToPath(new URL('../tsconfig.json', import.meta.url)),
    bundle: true, platform: 'node', format: 'esm', target: 'node22', sourcemap: false,
    // Bundled CommonJS dependencies use require only for Node builtins (and an
    // optional debug highlighter). Include mysql2 in the artifact itself.
    banner: { js: "import { createRequire as operatorCreateRequire } from 'node:module'; const require = operatorCreateRequire(import.meta.url);" },
  });
}
