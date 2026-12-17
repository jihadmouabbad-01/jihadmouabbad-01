// Fetch public GitHub data for the profile cards into profile/data/github.json.
// Uses the GitHub GraphQL API with GITHUB_TOKEN. Without a token it prints a
// message and exits cleanly, so `render.mjs` falls back to labelled sample data.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(await readFile(path.join(root, "profile/config.json"), "utf8"));

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log("GITHUB_TOKEN is not set - skipping fetch. Cards will use labelled sample data.");
  process.exit(0);
}

const query = `
  query($login: String!) {
    user(login: $login) {
      login
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      repositories(first: 100, ownerAffiliations: OWNER, orderBy: { field: PUSHED_AT, direction: DESC }) {
        totalCount
        nodes {
          stargazerCount
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges { size node { name } }
          }
        }
      }
      contributionsCollection {
        totalCommitContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays { date contributionCount }
          }
        }
      }
    }
  }`;

const res = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "User-Agent": "github-profile-readme-cards",
  },
  body: JSON.stringify({ query, variables: { login: config.username } }),
});

if (!res.ok) {
  console.error(`GitHub GraphQL request failed: ${res.status} ${res.statusText}`);
  process.exit(1);
}
const payload = await res.json();
if (payload.errors?.length) {
  console.error("GitHub GraphQL errors:", JSON.stringify(payload.errors, null, 2));
  process.exit(1);
}

const user = payload.data.user;
const repos = user.repositories.nodes ?? [];
const languageSizes = new Map();
for (const repo of repos) {
  for (const edge of repo.languages?.edges ?? []) {
    languageSizes.set(edge.node.name, (languageSizes.get(edge.node.name) ?? 0) + edge.size);
  }
}

const data = {
  fetchedAt: new Date().toISOString(),
  username: user.login,
  followers: user.followers.totalCount,
  repos: user.repositories.totalCount,
  stars: repos.reduce((sum, repo) => sum + (repo.stargazerCount ?? 0), 0),
  // Commits counted over the last year (GitHub's contributions window).
  commits: user.contributionsCollection.totalCommitContributions,
  pullRequests: user.pullRequests.totalCount,
  issues: user.issues.totalCount,
  languages: [...languageSizes.entries()]
    .map(([name, size]) => ({ name, size }))
    .sort((a, b) => b.size - a.size),
  calendar: {
    total: user.contributionsCollection.contributionCalendar.totalContributions,
    weeks: user.contributionsCollection.contributionCalendar.weeks.map((week) =>
      week.contributionDays.map((day) => ({ date: day.date, count: day.contributionCount })),
    ),
  },
};

await mkdir(path.join(root, "profile/data"), { recursive: true });
await writeFile(path.join(root, "profile/data/github.json"), JSON.stringify(data, null, 2) + "\n");
console.log(
  `Fetched @${data.username}: ${data.commits} commits (last year), ${data.pullRequests} PRs, ` +
    `${data.issues} issues, ${data.stars} stars, ${data.repos} repos, ${data.followers} followers.`,
);
