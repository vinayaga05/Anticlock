import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const root = '/app';
const baseline = JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url)));
const targets = {
  'api/dist/index.js': 'apps/api/dist/index.js',
  'api/dist/routes/local-directory.js': 'apps/api/dist/routes/local-directory.js',
  'contracts/dist/index.js': 'packages/contracts/dist/index.js',
};
const modules = {};
for (const [key, path] of Object.entries(targets)) {
  const content = readFileSync(root + '/' + path, 'utf8');
  if (createHash('sha256').update(content).digest('hex') !== baseline[key]) {
    throw new Error('Deployed baseline changed for ' + path);
  }
  modules[key] = content;
}
function replaceOnce(content, anchor, replacement) {
  if (content.split(anchor).length !== 2) throw new Error('Expected one patch anchor');
  return content.replace(anchor, replacement);
}
const index = 'api/dist/index.js';
modules[index] = replaceOnce(
  modules[index],
  'import { localDirectoryRoutes }',
  "import { publicServiceDirectoryRoutes, adminServiceDirectoryRoutes } from './routes/service-directory.js';\nimport { localDirectoryRoutes }",
);
const mount = "app.route('/admin/provider-discovery', discoveryAdminRoutes);";
modules[index] = replaceOnce(
  modules[index], mount,
  mount + "\napp.route('/v1/service-directory', publicServiceDirectoryRoutes);\napp.route('/admin/service-directory', adminServiceDirectoryRoutes);",
);
const legacy = 'api/dist/routes/local-directory.js';
modules[legacy] = replaceOnce(
  modules[legacy], 'const filters = [sql `publishable`];',
  "const filters = [sql `publishable`, sql `external_key NOT LIKE 'tn-needs-osm:%'`];",
);
modules['contracts/dist/index.js'] += "\nexport { DirectoryDetailsSchema } from './service-directory.js';\nexport { serviceDirectoryCategoryNames } from './service-directory-categories.js';\n";
for (const [key, path] of Object.entries(targets)) writeFileSync(root + '/' + path, modules[key]);
