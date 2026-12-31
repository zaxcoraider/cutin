import assert from 'node:assert/strict'; import { describe, it } from 'node:test'; import { network } from 'hardhat';
void describe('First Intro V2', async () => { const { fhevm, viem } = await network.create(); const w = await viem.getWalletClients(); const pub = await viem.getPublicClient(); const H:any=fhevm.helpers;
 const cost = async (h:any)=>{ const q = await fhevm.computeTransactionHCU(h); return `HCU ${q.globalHCU} depth ${q.maxHCUDepth} gas ${(await pub.getTransactionReceipt({hash:h})).gasUsed}`; };
 const A=(i:number)=>({account:w[i].account});
 const idTx = async (c:any,fn:string,i:number,v:bigint)=>{ const e=await H.encryptUint128({value:v,contractAddress:c.address,userAddress:w[i].account.address}); return c.write[fn]([e.externalEuint128,e.inputProof],A(i)); };
 const pay = async (c:any,i:number,v:bigint)=>{ const e=await H.encryptUint64({value:v,contractAddress:c.address,userAddress:w[i].account.address}); return c.write.pay([e.externalEuint64,e.inputProof],A(i)); };
 const dec = async (c:any,h:any,i:number)=>H.decryptUint64({euint64:h,contractAddress:c.address,userAddress:w[i].account.address});
 const ACME=777n, OTHER=888n;
 void it('second wallet still pays the first introducer; late introducer gets nothing', async () => { const c:any=await viem.deployContract('FirstIntroV2',[400n,100n]);
  await idTx(c,'register',1,OTHER); await idTx(c,'register',2,ACME); await idTx(c,'register',3,ACME);
  await idTx(c,'join',9,ACME); await idTx(c,'register',4,ACME); await c.write.linkWallet([w[8].account.address],A(9)); await c.write.check([0n,2n]); 
  await assert.rejects(pay(c,9,1n)); await c.write.check([0n,2n]);
  await pay(c,8,10_000_000000n); const got=[]; for(let i=0;i<3;i++){ await c.write.claim([0n,BigInt(i)],A(i+1)); got.push(await dec(c,await c.read.claimedOf([0n,BigInt(i)]),i+1)); }
  const back=await dec(c,await c.read.cashbackOf([0n]),8), net=await dec(c,await c.read.firmNetOf([0n]),0); console.log({got,back,net}); assert.deepEqual(got,[0n,400_000000n,0n]); assert.equal(back,100_000000n); assert.equal(net,9_500_000000n);
  await assert.rejects(c.write.claim([0n,3n],A(4))); });
 void it('no introduction: the firm keeps everything', async () => { const c:any=await viem.deployContract('FirstIntroV2',[400n,100n]); await idTx(c,'register',1,OTHER); await idTx(c,'join',9,ACME); await c.write.check([0n,5n]); await pay(c,9,1000n); assert.equal(await dec(c,await c.read.firmNetOf([0n]),0),1000n); });
 void it('100 introductions', async () => { const c:any=await viem.deployContract('FirstIntroV2',[400n,100n]); for(let i=0;i<100;i++) await idTx(c,'register',1+i%6,i===97?ACME:OTHER+BigInt(i)); await idTx(c,'join',9,ACME);
  for(let i=0;i<4;i++){ const h=await c.write.check([0n,25n]); if(i===0||i===3) console.log('check 25',await cost(h)); } console.log('pay',await cost(await pay(c,9,10_000_000000n))); const h=await c.write.claim([0n,97n],A(2)); console.log('claim',await cost(h)); assert.equal(await dec(c,await c.read.claimedOf([0n,97n]),2),400_000000n); });
});
