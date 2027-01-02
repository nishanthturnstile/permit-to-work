"""Deploy only successful, verified main builds into the internal Dokploy service."""

import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.request


ROOT = Path("/var/lib/ptw-internal")
PROJECT = "ptw-internal"
REPOSITORY = "nishanthturnstile/permit-to-work"
REGISTRY_IMAGE = f"ghcr.io/{REPOSITORY}"
GITHUB_API = f"https://api.github.com/repos/{REPOSITORY}"


def command(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, stdout=subprocess.PIPE, **kwargs).stdout.strip()


def github(path):
    request = urllib.request.Request(GITHUB_API + path, headers={"User-Agent": PROJECT})
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.load(response)


def dokploy(path, body=None):
    tasks = command("docker", "ps", "-q", "--filter", "label=com.docker.swarm.service.name=dokploy").splitlines()
    if len(tasks) != 1:
        raise RuntimeError("Expected exactly one running local Dokploy task")
    request = json.dumps({"path": path, "body": body, "key": (ROOT / "dokploy-api-key").read_text().strip()})
    result = command("docker", "exec", "-i", tasks[0], "node", "-e", """
const fs = require('node:fs');
const { path, body, key } = JSON.parse(fs.readFileSync(0, 'utf8'));
const response = fetch('http://127.0.0.1:3000/api/' + path, {
  method: body === null ? 'GET' : 'POST',
  headers: { 'x-api-key': key, 'content-type': 'application/json' },
  body: body === null ? undefined : JSON.stringify(body),
  signal: AbortSignal.timeout(15000),
});
response.then(async result => {
  if (!result.ok) throw new Error(path + ' returned HTTP ' + result.status);
  process.stdout.write(await result.text());
});
""", input=request, timeout=25)
    return json.loads(result) if result else {}


def write_state(path, data):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
        json.dump(data, file)
    os.replace(file.name, path)


def configure():
    name = "Permit to Work Internal Test"
    projects = dokploy("project.all")
    project = next((item for item in projects if item["name"] == name), None)
    if project is None:
        dokploy("project.create", {"name": name, "description": "Shared internal test deployment"})
        project = next(item for item in dokploy("project.all") if item["name"] == name)
    environments = project["environments"]
    if len(environments) != 1:
        raise RuntimeError("The Permit to Work project must have one environment")
    environment = environments[0]
    services = [item for item in environment.get("compose", []) if item["name"] == "Permit to Work"]
    if len(services) > 1:
        raise RuntimeError("More than one Permit to Work Compose service exists in the internal project")
    if services:
        service = dokploy(f"compose.one?composeId={services[0]['composeId']}")
    else:
        service = dokploy("compose.create", {
            "name": "Permit to Work", "appName": PROJECT, "environmentId": environment["environmentId"],
            "composeType": "docker-compose", "sourceType": "raw",
        })
    project_name = service["appName"]
    if not re.fullmatch(r"ptw-internal(?:-[a-z0-9]+)?", project_name):
        raise RuntimeError("Dokploy Compose project name differs from the internal installation")
    write_state(ROOT / "dokploy.json", {"composeId": service["composeId"], "projectName": project_name})
    print("Dokploy project and Compose service configured")


def latest_release():
    try:
        response = github("/actions/workflows/internal-release.yml/runs?branch=main&event=push&status=success&per_page=10")
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise
    eligible = [run for run in response["workflow_runs"] if (
        run["head_branch"] == "main" and run["event"] == "push" and run["conclusion"] == "success"
        and run["head_repository"]["full_name"].lower() == REPOSITORY
        and re.fullmatch(r"[a-f0-9]{40}", run["head_sha"])
    )]
    return max(eligible, key=lambda run: run["run_number"], default=None)


def compose(project_name, file, environment, *args, **kwargs):
    return command("docker", "compose", "-p", project_name, "--env-file", str(environment), "-f", str(file), *args, **kwargs)


def healthy(origin):
    try:
        with urllib.request.urlopen(origin + "/api/health/ready", timeout=3) as response:
            return json.load(response).get("ready") is True
    except (OSError, ValueError):
        return False


def wait_for_deployment(compose_id, project_name, image, port):
    for _ in range(60):
        service = dokploy(f"compose.one?composeId={compose_id}")
        status = service.get("composeStatus")
        if status == "error":
            raise RuntimeError("Dokploy reported a deployment error")
        if status == "done" and healthy(f"http://127.0.0.1:{port}"):
            containers = command("docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={project_name}").splitlines()
            if containers:
                running = json.loads(command("docker", "inspect", *containers))
                workloads = {item["Config"]["Labels"]["com.docker.compose.service"]: item["Config"]["Image"] for item in running}
                if all(workloads.get(name) == image for name in ("api", "push-worker")):
                    return
        time.sleep(5)
    raise RuntimeError("The selected release did not become ready in Dokploy")


def snapshot(project_name, file, environment, sha, evidence_volume):
    backup_root = ROOT / "backups"
    backup_root.mkdir(mode=0o700, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="snapshot-", dir=backup_root) as temporary:
        path = Path(temporary)
        with (path / "database.dump").open("wb") as output:
            subprocess.run([
                "docker", "compose", "-p", project_name, "--env-file", str(environment), "-f", str(file),
                "exec", "-T", "db", "pg_dump", "-U", "ptw_owner", "-d", "ptw", "-Fc",
            ], stdout=output, check=True, timeout=120)
        mount = command("docker", "volume", "inspect", "--format={{.Mountpoint}}", evidence_volume)
        compose(project_name, file, environment, "stop", "evidence", timeout=60)
        command("tar", "-C", mount, "-cf", str(path / "evidence.tar"), ".", timeout=300)
        destination = backup_root / f"pre-{sha[:12]}-{time.time_ns()}"
        path.rename(destination)
        print(f"Saved the coordinated recovery point at {destination}")


def deploy(retry):
    registration = json.loads((ROOT / "dokploy.json").read_text())
    compose_id, project_name = registration["composeId"], registration["projectName"]
    if not re.fullmatch(r"[A-Za-z0-9_-]+", compose_id) or not re.fullmatch(r"ptw-internal(?:-[a-z0-9]+)?", project_name):
        raise RuntimeError("Invalid Dokploy Compose service ID")
    service = dokploy(f"compose.one?composeId={compose_id}")
    if service["appName"] != project_name or service.get("composeStatus") == "running":
        raise RuntimeError("The internal Dokploy service has an unexpected name or a deployment in progress")

    release = latest_release()
    active_file = ROOT / "active.json"
    failed_file = ROOT / "failed.json"
    active = json.loads(active_file.read_text()) if active_file.exists() else {}
    failed = json.loads(failed_file.read_text()) if failed_file.exists() else {}
    if not release or release["run_number"] <= active.get("run_number", 0):
        return
    if failed and not retry:
        raise RuntimeError("A deployment needs review. Inspect Dokploy and use --retry to resume releases")

    sha = release["head_sha"]
    tag = f"{REGISTRY_IMAGE}:sha-{sha}"
    command("docker", "pull", tag, timeout=240)
    image = next(item for item in json.loads(command("docker", "image", "inspect", "--format={{json .RepoDigests}}", tag))
                 if re.fullmatch(re.escape(REGISTRY_IMAGE) + r"@sha256:[a-f0-9]{64}", item))
    with urllib.request.urlopen(f"https://raw.githubusercontent.com/{REPOSITORY}/{sha}/deploy/dokploy/compose.yaml", timeout=15) as response:
        manifest = response.read().decode()
    settings = (ROOT / "compose.env").read_text()
    variables = dict(line.split("=", 1) for line in settings.splitlines() if line and not line.startswith("#"))
    variables["PTW_APP_IMAGE"] = image
    rendered_env = "".join(f"{name}={value}\n" for name, value in variables.items())
    with tempfile.TemporaryDirectory(dir=ROOT) as temporary:
        file, environment = Path(temporary) / "compose.yaml", Path(temporary) / ".env"
        file.write_text(manifest)
        environment.write_text(rendered_env)
        compose(project_name, file, environment, "config", "--quiet", timeout=20)

        if active:
            state = compose(project_name, file, environment, "run", "--rm", "--no-deps", "-T", "migrate",
                            "node", "dist/migrate.js", "--check", timeout=90)
            if state not in ("current", "pending"):
                raise RuntimeError("Could not determine the database migration state")
            if state == "pending":
                compose(project_name, file, environment, "stop", "ingress", "api", "push-worker", timeout=60)
                try:
                    snapshot(project_name, file, environment, sha, variables.get("PTW_EVIDENCE_VOLUME", "ptw-internal-evidence"))
                except Exception:
                    compose(project_name, file, environment, "start", "evidence", "api", "ingress", "push-worker", timeout=90)
                    raise

        write_state(failed_file, {"commit": sha, "image": image, "run_number": release["run_number"]})
        release_dir = ROOT / "releases" / sha
        release_dir.mkdir(parents=True, exist_ok=True)
        (release_dir / "compose.yaml").write_text(manifest)
        (release_dir / ".env").write_text(rendered_env)
        dokploy("compose.update", {"composeId": compose_id, "composeFile": manifest, "autoDeploy": False})
        dokploy("compose.saveEnvironment", {"composeId": compose_id, "env": rendered_env, "createEnvFile": True})
        dokploy("compose.deploy", {"composeId": compose_id, "title": f"main {sha[:12]}", "description": image})
        wait_for_deployment(compose_id, project_name, image, variables.get("PTW_HTTP_PORT", "18080"))
        write_state(active_file, {"commit": sha, "image": image, "run_number": release["run_number"]})
        failed_file.unlink()
        print(f"Deployed {sha} as {image}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--configure", action="store_true")
    parser.add_argument("--retry", action="store_true")
    args = parser.parse_args()
    with (ROOT / "release.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.configure:
            configure()
        else:
            deploy(args.retry)
