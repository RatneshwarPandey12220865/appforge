"use client";

import { ChevronDown, ChevronRight, FileCode2, Folder } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";

interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
}

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", children: [] };
  for (const p of paths) {
    const parts = p.split("/");
    let node = root;
    parts.forEach((part, i) => {
      const isFile = i === parts.length - 1;
      node.children ??= [];
      let child = node.children.find((c) => c.name === part);
      if (!child) {
        child = { name: part, path: parts.slice(0, i + 1).join("/"), children: isFile ? undefined : [] };
        node.children.push(child);
      }
      node = child;
    });
  }
  const sort = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .sort((a, b) => (!!b.children === !!a.children ? a.name.localeCompare(b.name) : b.children ? 1 : -1))
      .map((n) => (n.children ? { ...n, children: sort(n.children) } : n));
  return sort(root.children ?? []);
}

export function FileTree({
  files,
  active,
  recentlyChanged,
  onSelect,
}: {
  files: string[];
  active: string | null;
  recentlyChanged: Set<string>;
  onSelect: (path: string) => void;
}) {
  const tree = useMemo(() => buildTree(files), [files]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const render = (nodes: TreeNode[], depth: number) =>
    nodes.map((n) => {
      const pad = { paddingLeft: 8 + depth * 12 };
      if (n.children) {
        const isCollapsed = collapsed.has(n.path);
        return (
          <div key={n.path}>
            <button
              style={pad}
              className="flex w-full items-center gap-1 py-1 text-left text-xs text-slate-400 hover:text-slate-200"
              onClick={() =>
                setCollapsed((s) => {
                  const next = new Set(s);
                  if (next.has(n.path)) next.delete(n.path);
                  else next.add(n.path);
                  return next;
                })
              }
            >
              {isCollapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              <Folder className="h-3.5 w-3.5 text-slate-500" />
              {n.name}
            </button>
            {!isCollapsed && render(n.children, depth + 1)}
          </div>
        );
      }
      return (
        <button
          key={n.path}
          style={pad}
          onClick={() => onSelect(n.path)}
          className={cn(
            "flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs",
            active === n.path ? "bg-ink-700 text-white" : "text-slate-300 hover:bg-ink-800",
          )}
        >
          <FileCode2 className="ml-4 h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span className="truncate">{n.name}</span>
          {recentlyChanged.has(n.path) && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-ember-400" />}
        </button>
      );
    });

  return <div className="scrollbar-thin h-full overflow-y-auto py-2">{render(tree, 0)}</div>;
}
