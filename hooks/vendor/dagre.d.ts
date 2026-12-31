/** The part of dagre that You Are Here uses. */
export type Point = { x: number; y: number }
export declare namespace graphlib {
  class Graph {
    constructor(options?: { multigraph?: boolean })
    setGraph(options: Record<string, unknown>): void
    graph(): { width?: number; height?: number }
    setDefaultEdgeLabel(label: () => object): void
    setNode(id: string, value: { width: number; height: number }): void
    setEdge(from: string, to: string, value: object, name: string): void
    node(id: string): Point & { width: number; height: number }
    edge(from: string, to: string, name: string): { points: Point[] }
  }
}
export declare function layout(graph: graphlib.Graph): void
