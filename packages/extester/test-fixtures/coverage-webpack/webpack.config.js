const path = require('path');
module.exports = (env) => ({
	target: 'node',
	mode: 'none',
	entry: './src/extension.ts',
	output: { path: path.resolve(__dirname, env.out), filename: 'extension.js', libraryTarget: 'commonjs2' },
	resolve: { extensions: ['.ts', '.js'] },
	module: { rules: [{ test: /\.ts$/, use: [{ loader: 'ts-loader' }] }] },
	devtool: 'nosources-source-map',
});
