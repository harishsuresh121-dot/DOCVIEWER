import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculate,colName} from './engine.js';
test('formulas and dependent ranges',()=>{assert.equal(calculate({A1:'10',A2:'20',B1:'=SUM(A1:A2)*2'},'B1'),60);assert.equal(calculate({A1:'=2+3*4'},'A1'),14);});
test('errors and cycles',()=>{assert.equal(calculate({A1:'=B1',B1:'=A1'},'A1'),'#CYCLE!');assert.equal(calculate({A1:'=1/0'},'A1'),'#DIV/0!');assert.equal(calculate({A1:'=alert(1)'},'A1'),'#FORMULA!');});
test('column names',()=>{assert.equal(colName(26),'AA');assert.equal(colName(701),'ZZ');});
