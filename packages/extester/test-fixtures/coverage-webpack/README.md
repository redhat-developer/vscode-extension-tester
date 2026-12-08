# Webpack-bundled extension fixture

Used by `src/test/coverage.test.ts` to check that `extest --coverage` maps a webpack
bundle back to its TypeScript sources (issue #1463).

- `bundle-default/dist/` is what the `yo code` webpack template builds:
  `mode: 'none'`, `devtool: 'nosources-source-map'` and webpack's default
  `webpack://<namespace>/./src/...` source paths.
- `bundle-hidden/dist/` is what a typical `vscode:prepublish` script builds:
  `--mode production --devtool hidden-source-map`, so the bundle is minified and has
  no `sourceMappingURL` comment.

The bundles are generated, so they sit in `dist/` folders, which static analysis (SonarCloud)
skips, and are excluded from Prettier: their source maps must match them byte for byte.

Rebuild them with webpack 5, ts-loader and TypeScript from this folder:

```sh
npx webpack --env out=bundle-default/dist
npx webpack --env out=bundle-hidden/dist --mode production --devtool hidden-source-map
```
