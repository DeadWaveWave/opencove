export const commandExamples: Record<string, string[]> = {
  ping: ['opencove ping', 'opencove --user-data ./profile ping'],
  status: ['opencove status', 'opencove status --pretty'],
  'project list': [
    'opencove project list',
    'opencove project list --fields id,name',
    'opencove project list -o table',
  ],
  'space list': [
    'opencove space list',
    'opencove space list --fields id,name,nodeCount',
    'opencove space list -o table',
    'opencove space list --archived',
  ],
  'space get': ['opencove space get Review', 'opencove space get --space @self --fields name,rect'],
  'node list': [
    'opencove node list',
    'opencove node list --kind agent --state exited',
    'opencove node list --fields id,title',
    'opencove node list --project @self -o table',
  ],
  'node get': ['opencove node get Progress', 'opencove node get node-123 --fields node.data'],
  'node delete': [
    'opencove node delete --node node-123',
    'opencove --user-data ./profile node delete --node node-123',
  ],
  'canvas focus node': ['opencove canvas focus node Progress'],
  'canvas focus space': ['opencove canvas focus space --space Review'],
  'api ops': [
    'opencove api ops --domains',
    'opencove api ops --search create',
    'opencove api ops --prefix node --fields id,cliCommand',
    'opencove api ops --kind query --fields id,summary',
  ],
  'api schema': [
    'opencove api schema node.create',
    'opencove api schema node.create --variant note',
    'opencove api schema system.operation.describe --pretty',
  ],
  'api call': [
    'opencove api call project.list',
    'opencove api call node.create --input-file ./new-note.json',
    `opencove api call filesystem.readFileBytes --input '{"uri":"file:///repo/logo.png"}' --bytes base64`,
  ],
}
/** Labels for nested groups in group help ("create <note|task|…>"). */
export const groupLabels: Record<string, string> = {
  'node create': 'Create a node of one kind',
  'node update': 'Update kind-specific fields of one node',
  'canvas focus': 'Show a node or Space in the window',
  'plugin prefs': "Read or change a plugin's preferences",
  'agent history': "Clear an agent's archived turns",
}
/** The most common intents of a noun, shown in its group help. */
export const groupExamples: Record<string, string[]> = {
  node: [
    'opencove node list --kind task',
    'opencove node get Progress --fields data.text',
    'opencove node create note --near @self --text "Review"',
    'opencove node move --node node-123 --to Review',
    'opencove node delete --kind terminal --state exited --all --dry-run',
  ],
  space: [
    'opencove space list',
    'opencove space create --name Review',
    'opencove space move --space Review --by 400,0',
    'opencove space archive --space Review --dry-run',
    'opencove worktree create --space Review --base main',
  ],
  agent: [
    'opencove agent list',
    'opencove agent prompt --node node-123 --text "Run the tests"',
    'opencove agent wait --node node-123 --until idle',
    'opencove agent read --node node-123',
  ],
  terminal: [
    'opencove terminal run "pnpm test" --wait',
    'opencove terminal read --node node-123',
    'opencove terminal list',
  ],
  task: [
    'opencove task list',
    'opencove task run --task Progress',
    'opencove task done Progress',
    'opencove node create task --title Review --requirement "Check the release notes"',
  ],
  settings: [
    'opencove settings list terminal font',
    'opencove settings get uiFontSize',
    'opencove settings set uiFontSize 20 --dry-run',
  ],
}
