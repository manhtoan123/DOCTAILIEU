const fs = require('node:fs');
const vm = require('node:vm');

function installNameStore(chrome) {
    const worker = { chrome, self: {} };
    vm.runInNewContext(fs.readFileSync('src/inject/nameStore.js', 'utf8'), worker);
    return worker.self.STVNameStore;
}

function getContentScriptPaths() {
    const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
    return manifest.content_scripts[0].js;
}

function loadContentScriptsInWindow(win) {
    for (const file of getContentScriptPaths()) {
        win.eval(fs.readFileSync(file, 'utf8'));
    }
}

module.exports = {
    installNameStore,
    getContentScriptPaths,
    loadContentScriptsInWindow
};
