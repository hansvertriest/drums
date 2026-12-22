#!/usr/bin/env node
// A stand-in for the `claude` CLI, for scripts/check.mjs: it never calls the API.
// It draws a small TUI-like screen in colour, echoes what is typed (Esc shows as ⎋),
// and stays alive until the line `/exit` is entered, then exits with code 0.
// `/fail` exits with code 1. The arguments drums passes (`--session-id <uuid>` or
// `--resume <uuid>`) show on the screen, so the check can tell a start from a resume.
const out = (text) => process.stdout.write(text);
const esc = (code) => `\x1b[${code}m`;
const [reset, bold, dim, cyan, magenta, green, yellow] = [0, 1, 2, 36, 35, 32, 33].map(esc);

const mode = process.argv.includes('--resume') ? 'resumed' : 'new';
const id = process.argv[process.argv.indexOf(mode === 'resumed' ? '--resume' : '--session-id') + 1] ?? '?';

// A box 44 columns wide; `pad` counts what shows, not the colour codes.
const pad = (text, shown) => text + ' '.repeat(Math.max(0, 42 - shown));
const cwd = process.cwd().split('/').pop().slice(0, 34);
out(`${cyan}╭${'─'.repeat(42)}╮${reset}\r\n`);
out(`${cyan}│${reset}${pad(` ${bold}${magenta}✻ FAKE CLAUDE${reset} ${dim}for the drums check${reset}`, 34)}${cyan}│${reset}\r\n`);
out(`${cyan}│${reset}${pad(`   ${dim}cwd:${reset} ${cwd}`, 8 + cwd.length)}${cyan}│${reset}\r\n`);
out(`${cyan}╰${'─'.repeat(42)}╯${reset}\r\n`);
out(`${green}● ${mode} conversation${reset} ${dim}${id}${reset}\r\n`);
out(`${yellow}Tip:${reset} type ${bold}/exit${reset} to quit\r\n\r\n`);
const prompt = () => out(`${bold}${magenta}>${reset} `);
prompt();

if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
let line = '';
process.stdin.on('data', (data) => {
  for (const ch of data) {
    if (ch === '\r' || ch === '\n') {
      out('\r\n');
      const typed = line.trim();
      line = '';
      if (typed === '/exit') process.exit(0);
      if (typed === '/fail') process.exit(1);
      if (typed) out(`${dim}you said:${reset} ${green}${typed}${reset}\r\n`);
      prompt();
    } else if (ch === '\x1b') out(`${yellow}⎋${reset}`);
    else if (ch === '\x03') out(`${yellow}^C${reset}`);
    else if (ch === '\x7f') {
      if (line) {
        line = line.slice(0, -1);
        out('\b \b');
      }
    } else if (ch >= ' ') {
      line += ch;
      out(ch);
    }
  }
});
process.stdin.on('end', () => process.exit(0));
process.on('SIGHUP', () => process.exit(0));
