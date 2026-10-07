/** How to open a file at a line in the editor a command names. */
export type Opening = { argv: string[]; needsTerminal: boolean }

const base = (command: string) => (command.split(/[\\/]/).at(-1) ?? '').replace(/\.(exe|cmd)$/i, '').toLowerCase()

export const openingFor = (editor: string, path: string, line: number | undefined): Opening => {
  const words = editor.trim().split(/\s+/)
  const name = base(words[0] ?? '')
  const at = line === undefined ? path : `${path}:${line}`
  if (/^(code|code-insiders|codium|vscodium|cursor|windsurf)$/.test(name)) return { argv: [...words, '-g', at], needsTerminal: false }
  if (/^(zed|subl|sublime_text)$/.test(name)) return { argv: [...words, at], needsTerminal: false }
  if (/^(hx|helix)$/.test(name)) return { argv: [...words, at], needsTerminal: true }
  if (/^(idea|webstorm|pycharm|goland|clion|rubymine|phpstorm|rider)$/.test(name))
    return { argv: [...words, ...(line === undefined ? [] : ['--line', String(line)]), path], needsTerminal: false }

  // vi, vim, nvim, nano, emacs, micro, kak and most others take +line.
  return { argv: [...words, ...(line === undefined ? [] : [`+${line}`]), path], needsTerminal: true }
}
