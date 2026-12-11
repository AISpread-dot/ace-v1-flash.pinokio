module.exports = {
  run: [{
    method: "fs.rm",
    params: { path: "app" }
  }, {
    when: "{{exists('data/acemusic/models')}}",
    method: "fs.rm",
    params: { path: "data/acemusic/models" }
  }]
}
