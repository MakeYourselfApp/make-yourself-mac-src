// Bundles tools/firebase-entry.js -> renderer/vendor/firebase.js. Run after upgrading firebase.
require('esbuild').buildSync({
  entryPoints: [require('path').join(__dirname, 'firebase-entry.js')],
  bundle: true, format: 'esm', minify: true, target: 'chrome120',
  outfile: require('path').join(__dirname, '..', 'renderer', 'vendor', 'firebase.js'),
  legalComments: 'none'
});
console.log('renderer/vendor/firebase.js built');
