process.env.NODE_ENV='test';
// Keep tests offline: the shared .env file has real AI and database settings,
// and dotenv does not replace values that are already set here.
process.env.MONGODB_URI='mongodb://127.0.0.1:27017/interview-prep-test';
process.env.AI_KEY='';
process.env.AI_API_KEY='';
process.env.AI_MODEL='fixture-model';
process.env.AI_BASE_URL='';
process.env.AI_EMBEDDING_MODEL='';
process.env.AI_FALLBACK_PROVIDER='';
process.env.AI_FALLBACK_API_KEY='';
process.env.AI_FALLBACK_MODEL='';
process.env.AI_FALLBACK_BASE_URL='';
process.env.AI_FALLBACK_2_PROVIDER='';
process.env.AI_FALLBACK_2_API_KEY='';
process.env.AI_FALLBACK_2_MODEL='';
process.env.AI_FALLBACK_2_BASE_URL='';
process.env.AI_FALLBACK_3_PROVIDER='';
process.env.AI_FALLBACK_3_API_KEY='';
process.env.AI_FALLBACK_3_MODEL='';
process.env.AI_FALLBACK_3_BASE_URL='';
process.env.SERPAPI_KEY='';
process.env.TAVILY_API_KEY='';
process.env.GOOGLE_CLIENT_ID='fixture-google-client';
process.env.GOOGLE_CLIENT_SECRET='fixture-google-secret';

// Supertest 6 calls app.listen(0) and reads app.address().port on the next
// line. Node 22 emits 'listening' asynchronously, so address() is still null
// and every request fails with "Cannot read properties of null (reading
// 'port')". Start the server on 127.0.0.1, wait for 'listening', then send the
// request. Close the server when its last request finishes so Jest exits.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Test = require('supertest/lib/test.js');
const proto: any = Test.prototype;
const originalServerAddress = proto.serverAddress;
const originalEnd = proto.end;

interface ServerState { port: Promise<number>; active: number }
const states = new WeakMap<object, ServerState>();

function stateFor(app: any): ServerState {
  const existing = states.get(app);
  if (existing) return existing;
  const state: ServerState = {
    port: new Promise<number>((resolve, reject) => {
      if (app.address()) {
        resolve(app.address().port);
        return;
      }
      const onError = (error: Error) => {
        app.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        app.off('error', onError);
        const address = app.address();
        if (!address) reject(new Error('Test server did not start'));
        else resolve(address.port);
      };
      app.once('error', onError);
      app.once('listening', onListening);
      app.listen(0, '127.0.0.1');
    }),
    active: 0,
  };
  states.set(app, state);
  return state;
}

proto.serverAddress = function serverAddress(app: any, path: string) {
  if (app.address()) return originalServerAddress.call(this, app, path);
  // Wait until the request is sent (end) to start the server, so a slow bind
  // never blocks building the request.
  this._pendingTestServer = app;
  return `http://127.0.0.1:0${path}`;
};

proto.end = function end(fn: (err: any, res: any) => void) {
  const app = this._pendingTestServer;
  if (!app) return originalEnd.call(this, fn);
  this._pendingTestServer = undefined;
  const state = stateFor(app);
  const done = typeof fn === 'function' ? fn : () => {};
  state.port.then((port: number) => {
    this.url = this.url.replace('127.0.0.1:0', `127.0.0.1:${port}`);
    state.active += 1;
    originalEnd.call(this, (err: any, res: any) => {
      state.active -= 1;
      if (state.active === 0) {
        states.delete(app);
        if (app._handle) {
          app.close(() => done(err, res));
          return;
        }
      }
      done(err, res);
    });
  }, (error: Error) => done(error, undefined));
  return this;
};
