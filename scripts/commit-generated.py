"""Commit the generated tree with the repository bot and reject concurrent branch edits."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys

directory = sys.argv[1]
subprocess.run(["git", "add", "-A", "--", directory], check=True)
def changed(filters):
    data = subprocess.check_output(["git", "diff", "--cached", "--no-renames", "--name-only",
                                    "--diff-filter=" + filters, "-z", "--", directory])
    return [path.decode() for path in data.split(b"\0") if path]

additions = [{"path": name, "contents": base64.b64encode(Path(name).read_bytes()).decode()}
             for name in changed("AM")]
deletions = [{"path": name} for name in changed("D")]
if additions or deletions:
    commit = {
        "branch": {"repositoryNameWithOwner": os.environ["GITHUB_REPOSITORY"],
                   "branchName": os.environ["TARGET"]},
        "expectedHeadOid": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        "message": {"headline": "chore: Align the client with the deployed API"},
        "fileChanges": {"additions": additions, "deletions": deletions},
    }
    query = """mutation ($input: CreateCommitOnBranchInput!) {
      createCommitOnBranch(input: $input) { commit { oid } }
    }"""
    subprocess.run(["gh", "api", "graphql", "--input", "-"], check=True, text=True,
                   input=json.dumps({"query": query, "variables": {"input": commit}}))
