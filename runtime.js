// Install and Start must use the same runtime, model library and settings.
module.exports = {
  ACEMUSIC_RUNTIME_DIR: "{{path.resolve(cwd, 'app/runtime')}}",
  XDG_CONFIG_HOME: "{{path.resolve(cwd, 'data/config')}}",
  XDG_DATA_HOME: "{{path.resolve(cwd, 'data')}}"
}
