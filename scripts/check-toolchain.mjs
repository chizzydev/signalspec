import process from 'node:process';
const expectedNode = '24.13.0';
const expectedNpm = '11.6.2';
const npm = process.env.npm_config_user_agent?.match(/npm\/([^ ]+)/)?.[1];
if (process.versions.node !== expectedNode || (npm && npm !== expectedNpm)) {
  console.error(`SignalSpec requires tested Node ${expectedNode} and npm ${expectedNpm}; found Node ${process.versions.node}, npm ${npm ?? 'not running under npm'}.`);
  process.exit(1);
}
