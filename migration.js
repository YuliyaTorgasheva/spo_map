import {saveCsv} from './csv.js?v=1';
import {rankNote,rate} from './migration-format.js?v=3';
const get=id=>document.getElementById(id);
const year=get('flow-year'),region=get('flow-region'),status=get('flow-status'),body=get('flow-body');
const fmt=n=>n==null?'—':n.toLocaleString('ru-RU');
let loaded=false;
get('migration-tab').addEventListener('click',async()=>{
    if(loaded)return;
    loaded=true;
    try {
        const response=await fetch('data/migration.json',{cache:'no-cache'});
        if(!response.ok)throw Error(response.status);
        const {names,flows}=await response.json();
        const ranks=await fetch('data/migration_ranks.json',{cache:'no-cache'}).then(r=>r.json());
        for(const y of [...new Set(flows.map(r=>r[0]))].sort().reverse())year.add(new Option(y,y));
        function draw(){
            const data=flows.filter(r=>r[0]===year.value);
            const id=region.value,rows=new Map();
            let local=null,incoming=0,outgoing=0;
            for(const [, ,a,b,n] of data){
                if(a!==id&&b!==id)continue;
                if(a===b){local=n;continue;}
                const other=a===id?b:a;
                if(!rows.has(other))rows.set(other,{name:names[other]||other});
                if(a===id){rows.get(other).out=n;outgoing+=n;}
                else{rows.get(other).in=n;incoming+=n;}
            }
            status.textContent='Год получения общего образования — '+data[0][1]+'.';
            const cards=get('flow-stats');cards.replaceChildren();
            for(const [label,n] of [['Выпускники местных школ, поступившие в СПО своего региона',local],['Прибыли из других регионов',incoming],['Уехали в другие регионы',outgoing],['Баланс по известным потокам',incoming-outgoing]]){
                const card=document.createElement('div'),value=document.createElement('strong');
                value.textContent=fmt(n);card.append(value,label);cards.append(card);
            }
            const ranking=ranks[year.value];
            const rank=ranking[id];
            if(rank){
                status.textContent+=' '+rankNote(rank);
                for(const [key,label] of [['incoming','притоку'],['outgoing','оттоку']]){
                    const card=document.createElement('div'),value=document.createElement('strong');
                    value.textContent=rate(rank[key+'_pct']);
                    card.append(value,'Место по '+label+' — '+rank[key+'_rank']+' из '+Object.keys(ranking).length);
                    cards.append(card);
                }
            }
            body.replaceChildren();
            const sorted=[...rows.values()].sort((a,b)=>(b.in||0)+(b.out||0)-(a.in||0)-(a.out||0));
            const download=get('flow-download');
            download.disabled=!sorted.length;
            download.onclick=()=>saveCsv('Миграция СПО — '+names[id]+' — '+year.value+'.csv',[
                ['Год мониторинга','Год выпуска из школы','Выбранный регион','Другой регион',
                 'Прибыли в выбранный регион, чел.','Выбыли из выбранного региона, чел.'],
                ...sorted.map(r=>[year.value,data[0][1],names[id],r.name,r.in,r.out])
            ]);
            for(const r of sorted){
                const tr=body.insertRow();
                for(const v of [r.name,fmt(r.in),fmt(r.out)])tr.insertCell().textContent=v;
            }
        }
        function options(){
            const prev=region.value;
            const ids=new Set(flows.filter(r=>r[0]===year.value).flatMap(r=>[r[2],r[3]]));
            region.replaceChildren();
            for(const id of [...ids].sort((a,b)=>names[a].localeCompare(names[b],'ru')))region.add(new Option(names[id],id));
            if(ids.has(prev))region.value=prev;
            draw();
        }
        year.onchange=options;region.onchange=draw;options();
    }catch(e){loaded=false;status.textContent='Не удалось загрузить данные миграции.';console.error(e);}
});
