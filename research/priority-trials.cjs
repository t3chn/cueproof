// Reference-only challenges. The ASR output is frozen for all variants.
// 'whole' retains the original positions for scoring after removing a cue.
const {polarity,change,negatives,values}=require('./meaning.cjs');
const {replacement}=require('./triage.cjs');
const opposites=[
  'before after','earlier later','early late','first last','old new','left right','more less','positive negative',
  'high low','higher lower','large small','same different','up down','yes no','public private','for against','inside outside',
  'income expense','from to','buy sell','sold bought','north south','east west','men women','man woman','day night',
  'year month','years months','weeks days','morning evening','million billion','decrease increase','increasing decreasing',
  'win lose','possible impossible','accept reject','accepted rejected','good bad','increase reduce','allowed banned',
  'will might','can must','would will','supply demand','out in','keep remove','open close','less more','legal illegal',
  'safe unsafe','profit loss','old young','he she','his her','may must','within outside','before during','today tomorrow',
  'до после','север юг','ранее позже','сначала потом','первый последний','утром вечером','днём ночью','день ночь',
  'за против','восток запад','северной южной','больше меньше','вверх вниз','могут должны','можно нельзя','дней недель',
  'лет месяцев','год месяц','года месяца','годов месяцев','слева справа','сегодня завтра','продать купить','начало конец',
  'выше ниже','рост падение','снижение повышение','началось закончилось','раньше позже','да нет','он она','принять отклонить'
];
const contrast={};
for(const pair of opposites){
  const [x,y]=pair.split(' ');
  contrast[x]??=y;
  contrast[y]??=x;
}
const types=['amount','negative','value','omit','prefix','replace','drop','contrast','extra','typo','whole'];
const dictionary={value:values,omit:negatives,prefix:polarity,contrast};
function mutate(cues,i,lang,mode){
  const cue=cues[i];
  if(Object.hasOwn(dictionary,mode))return change(cue,dictionary[mode]);
  if(mode==='whole')return i%7===2?null:cue;
  if(mode==='extra'){
    const replaced=replacement(cues,i,'word',lang);
    if(!replaced)return cue;
    const words=Array.from(cue.text.matchAll(/\p{L}+(?:['’]\p{L}+)*/gu)).filter(t=>t[0].length>=4);
    const mid=words[Math.floor(words.length/2)];
    return {...cue,text:replaced.slice(0,mid.index)+mid[0]+' '+replaced.slice(mid.index)};
  }
  const text=replacement(cues,i,mode==='replace'?'word':mode,lang);
  return text?.trim()?{...cue,text}:cue;
}
module.exports={types,mutate};
