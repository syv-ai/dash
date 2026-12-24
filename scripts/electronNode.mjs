// Runs a script under Electron's Node, whose ABI the native modules are built for:
//
//   node scripts/electronNode.mjs <script> [args…]
//
// A launcher because the variable has to be set the same way in sh and cmd.exe.
// Electron's own CLI takes it from there: it starts the binary with these
// arguments and this process's stdio, passes signals on and exits with its code.

process.env.ELECTRON_RUN_AS_NODE = '1';
await import('electron/cli.js');
