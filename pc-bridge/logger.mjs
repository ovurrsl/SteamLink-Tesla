import fs from 'node:fs';
import path from 'node:path';

export function createLogger(filePath, { maxBytes = 512 * 1024 } = {}) {
  const lines = [];
  function write(level, message) {
    const line = `${new Date().toISOString()} ${level} ${message}`;
    lines.push(line);
    if (lines.length > 200) lines.shift();
    if (!filePath) return line;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      let size = 0;
      try { size = fs.statSync(filePath).size; } catch { size = 0; }
      if (size > maxBytes) {
        const rotated = `${filePath}.1`;
        try { fs.rmSync(rotated, { force: true }); } catch { /* ignore */ }
        try { fs.renameSync(filePath, rotated); } catch { /* ignore */ }
      }
      fs.appendFileSync(filePath, `${line}\n`);
    } catch {
      // Konsol yine de çalışsın.
    }
    return line;
  }
  return {
    info(message) { return write('INFO', message); },
    warn(message) { return write('WARN', message); },
    error(message) { return write('ERROR', message); },
    tail(limit = 40) { return lines.slice(-limit); },
  };
}
