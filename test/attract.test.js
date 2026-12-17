const test = require('node:test');
const assert = require('node:assert/strict');
const score = require('../public/shared/attract.js');
const roles = ['left','center','right'];
test('opening stays together and each station leads once between group greetings',()=>{
  for (const seed of [120,324242,1797441747146]) {
    const sequences=new Set();
    for(let cycle=0;cycle<6;cycle++) {
      const leaders=[];
      for (let sec=0;sec<32;sec+=4) {
        const group=roles.map(role=>score(seed,cycle*32000+sec*1000+500,role));
        assert.ok(group.every(item=>item.id===group[0].id));
        if(sec<12) assert.ok(group.every(item=>item.name==='together' && item.time===sec+.5));
        else {
          assert.ok(group.every(item=>['idle','waiting','greeting'].includes(item.name) && item.time===.5));
          const lead=group.findIndex(item=>item.name==='greeting');
          if(lead>=0) {
            assert.deepEqual(group.map(x=>x.name).sort(),['greeting','idle','waiting']);
            leaders.push(lead);
          }
        }
      }
      sequences.add(leaders.join());
      assert.deepEqual(leaders.sort(),[0,1,2]);
    }
    assert.equal(sequences.size,6);
  }
});
