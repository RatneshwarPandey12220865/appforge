import { Octokit } from "@octokit/rest";

/**
 * Export a project to a new GitHub repository with the user's own token.
 * The repo is created with an initial commit (auto_init) because the Git Data
 * API refuses blobs on an empty repository; we then commit the full tree on top.
 */
export async function exportToGitHub(opts: {
  token: string;
  repoName: string;
  isPrivate: boolean;
  files: Record<string, string>;
  message?: string;
}): Promise<{ url: string; commitSha: string }> {
  const octokit = new Octokit({ auth: opts.token });
  const { data: me } = await octokit.users.getAuthenticated();
  const { data: repo } = await octokit.repos.createForAuthenticatedUser({
    name: opts.repoName,
    private: opts.isPrivate,
    auto_init: true,
    description: "Built with AppForge",
  });
  const owner = me.login;
  const branch = repo.default_branch ?? "main";
  const { data: ref } = await octokit.git.getRef({ owner, repo: repo.name, ref: `heads/${branch}` });

  const tree = await Promise.all(
    Object.entries(opts.files).map(async ([path, content]) => {
      const { data: blob } = await octokit.git.createBlob({
        owner,
        repo: repo.name,
        content: Buffer.from(content, "utf8").toString("base64"),
        encoding: "base64",
      });
      return { path, mode: "100644" as const, type: "blob" as const, sha: blob.sha };
    }),
  );
  const { data: newTree } = await octokit.git.createTree({ owner, repo: repo.name, tree });
  const { data: commit } = await octokit.git.createCommit({
    owner,
    repo: repo.name,
    message: opts.message ?? "Export from AppForge",
    tree: newTree.sha,
    parents: [ref.object.sha],
  });
  await octokit.git.updateRef({ owner, repo: repo.name, ref: `heads/${branch}`, sha: commit.sha, force: true });
  return { url: repo.html_url, commitSha: commit.sha };
}
