import {saveCsv} from './csv.js?v=1';
import {rankNote,rate,partialRegions,partialNote} from './migration-format.js?v=4';
const get=id=>document.getElementById(id);
const year=get('flow-year'),region=get('flow-region'),status=get('flow-status');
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
        get('flow-viz').hidden=false;
        function draw(exportRows){
            const data=flows.filter(r=>r[0]===year.value);
            const source=get('flow-source');
            const reportId=region.value&&!partialRegions.has(region.value)?region.value:'10301';
            source.href='https://monitoring.miccedu.ru/iam/'+year.value+'/_spo/material.php?type=2&id='+reportId;
            source.textContent='мониторинг СПО за '+year.value+' год · '+names[reportId].trim();
            get('flow-method').hidden=!region.value;
            get('flow-stats').replaceChildren();
            if(!region.value){
                status.textContent='Выберите регион, чтобы сравнить приток и отток.';
                get('flow-download').disabled=false;
                get('flow-download').onclick=()=>saveCsv('Потоки СПО — '+year.value+'.csv',[
                    ['Год мониторинга','Год выпуска из школы','Регион школы','Регион поступления','Человек'],
                    ...exportRows.map(([y,c,a,b,n])=>[y,c,names[a],names[b],n])
                ]);
                return;
            }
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
            status.textContent=year.value+' · '+names[id].trim();

            const cards=get('flow-stats');cards.replaceChildren();
            if(partialRegions.has(id)){
                if(![...rows.values()].some(r=>r.in!=null))incoming=null;
                if(![...rows.values()].some(r=>r.out!=null))outgoing=null;
            }
            for(const [label,n] of [['Выпускники местных школ, поступившие в СПО своего региона',local],['Прибыли из других регионов',incoming],['Уехали в другие регионы',outgoing],['Баланс по известным потокам',incoming==null||outgoing==null?null:incoming-outgoing]]){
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

            const sorted=[...rows.values()].sort((a,b)=>(b.in||0)+(b.out||0)-(a.in||0)-(a.out||0));
            const download=get('flow-download');
            download.disabled=!sorted.length;
            download.onclick=()=>saveCsv('Миграция СПО — '+names[id]+' — '+year.value+'.csv',[
                ['Год мониторинга','Год выпуска из школы','Выбранный регион','Другой регион',
                 'Прибыли в выбранный регион, чел.','Выбыли из выбранного региона, чел.'],
                ...sorted.map(r=>[year.value,data[0][1],names[id],r.name,r.in,r.out])
            ]);
        }
        initFlows(names,flows,draw);
    }catch(e){loaded=false;status.textContent='Не удалось загрузить данные миграции.';console.error(e);}
});

function initFlows(names,flows,draw){
    const el=id=>get('flow-'+id);
    const area=region,local=el('local'),chart=el('chart'),ctx=chart.getContext('2d');
    const ids=Object.keys(names).sort((a,b)=>names[a].localeCompare(names[b],'ru'));
    const fmt=n=>n.toLocaleString('ru-RU');
    for(const y of [...new Set(flows.map(r=>r[0]))].sort().reverse())year.add(new Option(y,y));
    area.add(new Option('Все регионы',''));
    for(const id of ids)area.add(new Option(names[id].trim(),id));
    let columnHits=[],hover=null,rows,totals,total,w,h,left,right,links;
    function layout(){
        const data=flows.filter(r=>r[0]===year.value);
        rows=data.filter(r=>local.checked||r[2]!==r[3]);
        totals=[new Map(),new Map()];total=0;
        for(const r of rows){
            total+=r[4];
            totals.forEach((m,i)=>m.set(r[i+2],(m.get(r[i+2])||0)+r[4]));
        }
        el('note').textContent='Год получения общего образования — '+data[0][1]+'. '+(local.checked?'Включены поступившие в своём регионе.':'Показаны только межрегиональные потоки.')+' В списке 89 регионов. Прочерк означает отсутствие опубликованного значения.';
        w=Math.max(820,el('frame').clientWidth);
        left=300;right=w-left;
        links=rows.map(([, ,a,b,n])=>({a,b,n})).sort((a,b)=>a.n-b.n);
        hover=null;
        paint();
    }
    const districts=['ЦФО','СЗФО','ЮФО','СКФО','ПФО','УФО','СФО','ДФО','Прочие'];
    const palette=['#ac365e','#50629d','#e38d27','#b75229','#008880','#75a741','#3887bf','#9460aa','#788691'];
    function district(id){
        const k=Number(id.slice(0,3)),n=Number(id.slice(-2));
        if(k===113)return n<=2?2:8;
        if(k===106)return [1,2,7].includes(n)?2:4;
        if(k===107)return [1,3,11].includes(n)?2:3;
        if(k===108)return [1,4,5].includes(n)?5:4;
        if(k===109)return [6,8,9].includes(n)?5:6;
        if(k===110)return [3,4].includes(n)?7:6;
        return {101:1,102:1,103:0,104:4,105:0,111:7,112:1}[k];
    }
    const legend=el('district-key');
    districts.forEach((name,i)=>{
        const label=document.createElement('span');
        label.style.borderLeft='5px solid '+palette[i];label.style.paddingLeft='5px';
        label.textContent=name;legend.append(label);
    });
    function paint(){
        const id=hover?.id||area.value;
        const active=l=>!id||l.a===id||l.b===id;
        const connected=[new Map(),new Map()];
        ctx.clearRect(0,0,w,h);

        const grad=ctx.createLinearGradient(left,0,right,0);grad.addColorStop(0,'#287bad');grad.addColorStop(1,'#d87549');
        const visible=links.filter(active);
        for(const l of visible){
            connected[0].set(l.a,(connected[0].get(l.a)||0)+l.n);
            connected[1].set(l.b,(connected[1].get(l.b)||0)+l.n);
        }
        // Reserve room for text separately from the quantitative height of each bar.
        const positions=[new Map(),new Map()];
        const selected=area.value;
        const columns=[0,1].map(i=>ids.map(id=>({id})).filter(b=>!selected||b.id===selected||connected[i].has(b.id))
            .sort((a,b)=>district(a.id)-district(b.id)||names[a.id].localeCompare(names[b.id],'ru')));
        const rowCount=Math.max(...columns.map(c=>c.length));
        const gap=21;
        const groupGap=10;
        const groups=Math.max(...columns.map(c=>new Set(c.map(b=>district(b.id))).size));
        const desired=rowCount*gap+groupGap*(groups-1)+24+Math.min(350,Math.max(90,rowCount*4));
        if(h!==desired||chart.style.width!==w+"px"){
            chart.style.width=w+"px";chart.width=Math.round(w*Math.min(devicePixelRatio||1,2));
            h=desired;
            const pixel=Math.min(devicePixelRatio||1,2);
            chart.height=Math.round(h*pixel);chart.style.height=h+'px';ctx.setTransform(pixel,0,0,pixel,0,0);
        }
        const available=h-24-gap*rowCount-groupGap*(groups-1);

        const factor=available/Math.max(1,...columns.map((col,i)=>col.reduce((sum,b)=>sum+(totals[i].get(b.id)||0),0)));
        for(let i=0;i<2;i++){
            let top=12+gap/2;
            let lastGroup;
            for(const b of columns[i]){
                const group=district(b.id);
                if(lastGroup!==undefined&&lastGroup!==group)top+=groupGap;
                lastGroup=group;
                const size=(connected[i].get(b.id)||0)*factor;
                const rowHeight=(totals[i].get(b.id)||0)*factor;
                const y=top+rowHeight/2;
                positions[i].set(b.id,{y,size,offset:y-size/2});
                top+=rowHeight+gap;
            }
        }
        if(!hover)columnHits=positions.map(m=>Array.from(m,([id,b])=>({id,y:b.y})));
        for(const l of visible){
            const source=positions[0].get(l.a),target=positions[1].get(l.b);
            const width=l.n*factor,start=source.offset+width/2,end=target.offset+width/2;
            source.offset+=width;target.offset+=width;
            ctx.strokeStyle=id?(l.a===id?'#217ba9':'#cb602e'):grad;
            ctx.globalAlpha=id?.71:Math.min(.62,.07+width*.13);
            ctx.lineWidth=Math.max(.12,width);
            ctx.beginPath();ctx.moveTo(left,start);ctx.bezierCurveTo(w*.50,start,w*.50,end,right,end);ctx.stroke();
        }
        ctx.globalAlpha=1;
        for(let i=0;i<2;i++){
            const x=i?right:left;
            const sorted=columns[i].map(b=>({id:b.id,...positions[i].get(b.id)}));

            for(const b of sorted){
                const n=connected[i].get(b.id),chosen=b.id===id;
                ctx.fillStyle=chosen?'#112e48':n?(i?'#bc552b':'#166493'):'#c8d3dc';
                const size=b.size;
                if(size>0)ctx.fillRect(i?x:x-6,b.y-size/2,6,size);

                ctx.fillStyle=palette[district(b.id)];
                ctx.fillRect(i?x+9:3,b.y-gap/2-size/2+1,4,Math.max(2,gap+size-2));
                const font=13;
                ctx.font=(chosen?'bold ':'')+font+'px "Source Sans 3", Arial';ctx.textBaseline='middle';
                ctx.fillStyle=chosen?'#102a40':n?'#263f52':'#81909d';
                const value=n?fmt(n):'—';
                ctx.textAlign=i?'left':'right';ctx.fillText(value,i?x+17:x-10,b.y);
                const space=left-ctx.measureText(value).width-32;
                const name=names[b.id].trim();
                ctx.textAlign=i?'right':'left';ctx.fillText(name,i?w-6:12,b.y,space);
            }
        }
        el('summary').replaceChildren();
        const partial=partialRegions.has(id);
        const note=el('partial-note');
        note.hidden=!partial;
        note.textContent=partial?(year.value==='2023'?'За 2023 год сведения о потоках этого региона отсутствуют. ':''+partialNote+' ')+(local.checked?'Внутрирегиональный поток показать невозможно.':''):'';
        const amount=i=>partial&&!totals[i].has(id)?'—':fmt(totals[i].get(id)||0);
        const parts=id?[names[id].trim(),'В другие регионы: '+amount(0),'Из других регионов: '+amount(1)]:['Все регионы',fmt(total)+' человек',fmt(rows.length)+' направлений'];
        if(id&&local.checked&&!partial)parts.splice(1,2,'Из школ региона: '+amount(0),'В колледжи региона: '+amount(1));
        for(const part of parts){const span=document.createElement('span');span.textContent=part;el('summary').append(span)}
    }
    function hit(e){
        const x=e.offsetX,y=e.offsetY;
        if(x>left&&x<right)return null;
        const b=columnHits[x<=left?0:1].reduce((a,b)=>Math.abs(b.y-y)<Math.abs(a.y-y)?b:a);
        return Math.abs(b.y-y)<=12?{id:b.id,side:x<=left?0:1}:null;
    }
    chart.onpointermove=e=>{if(e.pointerType==='touch'||area.value)return;const next=hit(e);if(next?.id!==hover?.id||next?.side!==hover?.side){hover=next;paint()}};
    chart.onpointerleave=()=>{hover=null;paint()};
    function showSelection(){
        hover=null;paint();draw(rows);
        if(el('summary').getBoundingClientRect().top<0)el('summary').scrollIntoView({block:'start'});
    }
    chart.onclick=e=>{const b=hit(e);if(b){const clear=area.value===b.id;area.value=clear?'':b.id;showSelection()}};
    area.onchange=showSelection;
    el('reset').onclick=()=>{area.value='';showSelection()};
    year.onchange=local.onchange=()=>{hover=null;layout();draw(rows)};
    const observer=new ResizeObserver(()=>{if(el('frame').clientWidth&&el('frame').clientWidth!==w)layout()});
    observer.observe(el('frame'));
    window.addEventListener('resize',()=>{if(el('frame').clientWidth)layout()});
    layout();
    draw(rows);
    document.fonts.load('13px "Source Sans 3"').then(()=>{if(el('frame').clientWidth)layout()});
}
