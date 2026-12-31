/** The part of Lezer that You Are Here uses: one parser for each language, and a walk through what it read. */
export type Language = 'ts' | 'tsx' | 'jsx' | 'python' | 'java' | 'go' | 'rust' | 'cpp' | 'php'
export type SyntaxNode = { readonly name: string; readonly from: number; readonly to: number }
export declare const parsers: Record<
  Language,
  { parse(text: string): { iterate(spec: { enter(node: SyntaxNode): boolean | void; leave?(node: SyntaxNode): void }): void } }
>
