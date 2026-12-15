import test from 'node:test';
import assert from 'node:assert/strict';
import { defineRoute,defineHook,defineAuthHook,defineJob,extensionApiVersion } from '../dist/esm/server.js';
test('server entrypoint exports stable definition helpers without a frontend transport',()=>{
 assert.equal(extensionApiVersion,1);
 const handler=()=>{};
 assert.equal(defineRoute({method:'GET',path:'/hello',handler}).kind,'route');
 assert.equal(defineHook({event:'beforeCreate',handler}).handler,handler);
 assert.equal(defineAuthHook({event:'after:signup',handler}).kind,'authHook');
 assert.equal(defineJob({name:'reminder',handler}).kind,'job');
});
