export interface WorkspaceFileNode {
  id: string;
  name: string;
  path: string;
  displayPath: string;
  isDir?: boolean;
  children?: WorkspaceFileNode[];
  content?: string;
  updatedAgo?: string;
}

export function flattenWorkspaceFiles(nodes: WorkspaceFileNode[]): WorkspaceFileNode[] {
  const flat: WorkspaceFileNode[] = [];
  for (const node of nodes) {
    if (node.isDir && node.children) {
      flat.push(...flattenWorkspaceFiles(node.children));
    } else if (!node.isDir) {
      flat.push(node);
    }
  }
  return flat;
}
