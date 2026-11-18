const { contextBridge, ipcRenderer } = require('electron');

const eventChannels = Object.freeze({
  snapshot: 'signalspec:native:snapshot',
  blinkEdge: 'signalspec:native:blink-edge',
  error: 'signalspec:native:error',
  frame: 'signalspec:native:frame',
  captureTruth: 'signalspec:native:capture-truth',
});

let nextSubscriptionId = 1;
const subscriptions = new Map();

contextBridge.exposeInMainWorld(
  'signalspecNative',
  Object.freeze({
    start(apiKey) {
      return ipcRenderer.invoke('signalspec:native:start', apiKey);
    },

    stop() {
      return ipcRenderer.invoke('signalspec:native:stop');
    },

    subscribe(eventName, callback) {
      const channel = eventChannels[eventName];
      if (!channel) throw new Error(`Unsupported SignalSpec native event: ${eventName}`);
      if (typeof callback !== 'function') throw new Error('SignalSpec native callback must be a function.');

      const id = nextSubscriptionId++;
      const handler = (_event, payload) => callback(payload);

      subscriptions.set(id, { channel, handler });
      ipcRenderer.on(channel, handler);
      return id;
    },

    unsubscribe(id) {
      const subscription = subscriptions.get(id);
      if (!subscription) return;
      ipcRenderer.removeListener(subscription.channel, subscription.handler);
      subscriptions.delete(id);
    },
  }),
);
