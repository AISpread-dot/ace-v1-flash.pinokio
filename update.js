module.exports = {
  run: [{
    method: "shell.run",
    params: {
      shell: "bash",
      message: "if git remote get-url origin >/dev/null 2>&1; then git pull --ff-only; fi"
    }
  }, {
    method: "script.start",
    params: { uri: "install.js" }
  }]
}
