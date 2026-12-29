// Align recognized word streams with ordered equal-word anchors.
// Small-clip diagnostic only. Quadratic memory is unsuitable for long media.
module.exports=function anchor(words,other){
  const n=words.length,m=other.length;
  const key=s=>s.toLowerCase().replaceAll('ё','е');
  const dp=Array.from({length:n+1},()=>new Float64Array(m+1));
  const weight=(i,j)=>{
    const d=Math.abs(words[i].start-other[j].start);
    return d<4 && key(words[i].word)===key(other[j].word)?1-d/8:-Infinity;
  };
  for(let i=1;i<=n;i++)for(let j=1;j<=m;j++)
    dp[i][j]=Math.max(dp[i-1][j],dp[i][j-1],dp[i-1][j-1]+weight(i-1,j-1));
  const pairs=[];
  let i=n,j=m;
  while(i&&j){
    if(dp[i][j]===dp[i-1][j])i--;
    else if(dp[i][j]===dp[i][j-1])j--;
    else pairs.push([--i,--j]);
  }
  let prev=-1,from=0;
  for(const [a,b] of [...pairs.reverse(),[n,m]]){
    const to=a===n?Math.max(words.at(-1).end,from):other[b].start;
    for(let k=prev+1;k<a;k++){
      words[k].start=from+(to-from)*(k-prev-1)/(a-prev-1);
      words[k].end=from+(to-from)*(k-prev)/(a-prev-1);
    }
    if(a<n){
      words[a].start=other[b].start;
      words[a].end=from=other[b].end;
    }
    prev=a;
  }
};
