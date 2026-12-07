# Webpack-bundled extension fixture

Used by `src/test/coverage.test.ts` to check that `extest --coverage` maps a webpack
bundle back to its TypeScript sources (issue #1463).

- `bundle-default/` is what the `yo code` webpack template builds:
  `mode: 'none'`, `devtool: 'nosources-source-map'` and webpack's default
  `webpack://<namespace>/./src/...` source paths.
- `bundle-hidden/` is what a typical `vscode:prepublish` script builds:
  `--mode production --devtool hidden-source-map`, so the bundle is minified and has
  no `sourceMappingURL` comment.

Rebuild them with webpack 5, ts-loader and TypeScript from this folder:

```sh
npx webpack --env out=bundle-default
npx webpack --env out=bundle-hidden --mode production --devtool hidden-source-map
```
