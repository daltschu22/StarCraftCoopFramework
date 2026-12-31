"""Select a merged PR's patch version and publish its verified Windows assets."""

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

STABLE = re.compile(r"v([0-9]+)\.([0-9]+)\.([0-9]+)")
VERSION = re.compile(r"v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?")


def files_for(tag):
    if not VERSION.fullmatch(tag):
        raise ValueError("Invalid release version.")
    return (
        f"StarCraftCoopLauncher-{tag}.exe",
        f"StarCraftCoopLauncher-{tag}.zip",
        f"StarCraftCoopMapKit-{tag}.zip",
        f"Checksums-{tag}.txt",
    )


def api(path, *, method="GET", payload=None, pages=False):
    cmd = ["gh", "api", f"repos/{os.environ['GITHUB_REPOSITORY']}/{path}", "--method", method]
    if pages:
        cmd += ["--paginate", "--slurp"]
    if payload is not None:
        cmd += ["--input", "-"]
    data = json.loads(subprocess.check_output(cmd, input=None if payload is None else json.dumps(payload).encode()))
    return [item for page in data for item in page] if pages else data


def next_patch(tags, sha):
    versions = {}
    for tag in tags:
        match = STABLE.fullmatch(tag["name"])
        if match:
            if tag["commit"]["sha"] == sha:
                return None
            versions[tuple(map(int, match.groups()))] = tag["name"]
    major, minor, patch = max(versions, default=(0, 0, 0))
    previous = versions.get((major, minor, patch))
    if previous and api(f"compare/{previous}...{sha}?per_page=1")["status"] == "behind":
        return None  # An older run must never supersede a later merge.
    return f"v{major}.{minor}.{patch + 1}"


def merged_pr(sha, repo):
    # The push can arrive just before the merge appears in the PR index.
    for delay in (0, 2, 5, 10):
        if delay:
            time.sleep(delay)
        for pr in api(f"commits/{sha}/pulls?per_page=100", pages=True):
            if (pr["merged_at"] and pr["merge_commit_sha"] == sha and pr["base"]["ref"] == "main"
                    and pr["base"]["repo"]["full_name"] == repo):
                return pr["number"]
    return None


def pr_changes(number):
    pr = api(f"pulls/{number}")
    # Prefer text written for the release. Stop at the next Markdown heading
    # so checks and review details stay on the PR.
    parts = re.split(r"^#{1,6}[ \t]+(.+)$", pr["body"] or "", flags=re.MULTILINE)
    sections = {heading.strip().casefold(): text.strip()
                for heading, text in zip(parts[1::2], parts[2::2])}
    for heading in ("release notes", "what changed", "what changes", "changes"):
        if sections.get(heading):
            changes = sections[heading]
            break
    else:
        changes = f"- {pr['title']}"
    return f"{changes}\n\n[Full changes in #{number}]({pr['html_url']})"


def plan(event, ref, sha, version, repo):
    if event == "workflow_dispatch":
        if not version:
            return "artifacts", "", ""
        if ref != "refs/heads/main" or not VERSION.fullmatch(version):
            raise ValueError("For a draft, run on main with a version such as v1.2.3 or v1.2.3-rc.1.")
        return "draft", version, ""
    if event == "push" and ref.startswith("refs/tags/"):
        tag = ref.removeprefix("refs/tags/")
        if not VERSION.fullmatch(tag):
            raise ValueError("Expected a version tag.")
        return "draft", tag, ""
    if event == "push" and ref == "refs/heads/main":
        number = merged_pr(sha, repo)
        if number:
            version = next_patch(api("tags?per_page=100", pages=True), sha)
            if version:
                return "publish", version, number
    return "skip", "", ""


def verify_assets(assets, expected):
    uploaded = {item["name"]: item.get("digest") for item in assets if item["state"] == "uploaded"}
    if len(assets) != len(expected) or uploaded != expected:
        raise ValueError("GitHub assets do not match the four checked downloads. Leaving the release in draft.")


def publish(tag, sha, run, notes):
    if not STABLE.fullmatch(tag) or not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("Invalid automatic release target.")
    marker = f"<!-- auto-release {run} {sha} -->"
    repo = os.environ["GITHUB_REPOSITORY"]
    files = files_for(tag)
    expected = {name: "sha256:" + hashlib.sha256(Path(name).read_bytes()).hexdigest() for name in files}
    # A failed upload can leave a draft behind. Only resume our own run.
    matching = [r for r in api("releases?per_page=100", pages=True) if r["tag_name"] == tag]
    if matching:
        release, = matching
        if marker not in (release["body"] or "") or release["target_commitish"] != sha:
            raise ValueError("An unrelated release already owns this version.")
        if not release["draft"]:
            print(f"{tag} is already published.")
            return
    else:
        release = api("releases", method="POST", payload={
            "tag_name": tag, "target_commitish": sha, "draft": True, "name": f"StarCraft Mod Framework {tag}",
            "body": notes + "\n\n" + marker,
        })
    path = f"releases/{release['id']}"
    present = {a["name"]: a.get("digest") for a in release["assets"] if a["state"] == "uploaded"}
    pending = [name for name in files if present.get(name) != expected[name]]
    if pending:
        subprocess.run(["gh", "release", "upload", tag, "--repo", repo, "--clobber", *pending], check=True)
    draft = api(path)
    if (not draft["draft"] or draft["target_commitish"] != sha or draft["tag_name"] != tag
            or marker not in draft["body"]):
        raise ValueError("The draft changed during upload.")
    verify_assets(draft["assets"], expected)
    # GitHub creates the tag on publication at target_commitish. Don't use
    # the moving tip of main, reuse a manual tag, or publish a stale retry.
    if next_patch(api("tags?per_page=100", pages=True), sha) != tag:
        raise ValueError("The version or target changed during the build. Check tags before retrying.")
    result = api(path, method="PATCH", payload={"draft": False, "make_latest": "true"})
    if result["draft"] or api(f"git/ref/tags/{tag}")["object"]["sha"] != sha:
        raise ValueError("The published tag did not match the tested commit.")
    print(result["html_url"])


if __name__ == "__main__":
    env = os.environ
    if sys.argv[1] == "plan":
        mode, tag, number = plan(env["GITHUB_EVENT_NAME"], env["GITHUB_REF"], env["GITHUB_SHA"],
                                 env.get("VERSION", ""), env["GITHUB_REPOSITORY"])
        print(f"Release plan: {mode} {tag} {number}")
        with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            print(f"mode={mode}\ntag={tag}\npr={number}", file=output)
    elif sys.argv[1] == "changes":
        print(pr_changes(env["PR"]))
    elif sys.argv[1] == "publish":
        publish(env["TAG"], env["GITHUB_SHA"], env["GITHUB_RUN_ID"], Path("notes.md").read_text(encoding="utf-8"))
    else:
        raise ValueError("Expected plan, changes or publish.")
