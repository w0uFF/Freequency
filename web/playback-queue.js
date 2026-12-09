'use strict';
(function(root){
 class PlaybackQueue {
  constructor(){this.items=[];this.history=[];this.explicit=false;}
  add(id,next=false){this.explicit=true;next?this.items.unshift(id):this.items.push(id)}
  replace(ids){this.explicit=true;this.items=[...ids];this.history=[]}
  remove(index){if(Number.isInteger(index)&&index>=0&&index<this.items.length)this.items.splice(index,1)}
  move(index,delta){const target=index+delta;if(index>=0&&index<this.items.length&&target>=0&&target<this.items.length)[this.items[index],this.items[target]]=[this.items[target],this.items[index]]}
  prune(valid){this.items=this.items.filter(id=>valid.has(id));this.history=this.history.filter(id=>valid.has(id))}
  take(){return this.items.shift()??null}
  clear(){this.items=[];this.explicit=true}
  record(id){if(id)this.history.push(id)}
  previous(){return this.history.pop()??null}
 }
 if(typeof module==='object')module.exports={PlaybackQueue};else root.PlaybackQueue=PlaybackQueue;
})(typeof globalThis==='object'?globalThis:this);
