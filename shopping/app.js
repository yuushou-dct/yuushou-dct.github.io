const $=s=>document.querySelector(s)
const icons=['layout-grid','headphones','shirt','armchair','lamp','flower-2','bike','tent']
const cats=[...new Set(['すべて','家電・デジタル','ファッション','インテリア','生活雑貨','美容・コスメ','スポーツ','アウトドア',...products.map(p=>p[1])])]
let slide=0, mode='', saved=new Set()
try{saved=new Set(JSON.parse(localStorage.yuushouShopping||'[]'))}catch{}
const icon=name=>'<i data-lucide="'+name+'"></i>'
cats.forEach((cat,i)=>{
 const btn=document.createElement('button')
 btn.innerHTML=icon(icons[i]||'tag')
 btn.append(cat)
 btn.onclick=()=>show(cat)
 $('nav').append(btn)
})
function banner(index){
 slide=(index+banners.length)%banners.length
 const [src,title,desc,,color]=banners[slide]
 $('#hero').style.background=color
 $('#hero img').src='images/'+src
 $('h1').textContent=title
 $('#hero p').textContent=desc
 $('#dots').replaceChildren()
 banners.forEach((_,i)=>{
  const dot=document.createElement('button')
  dot.ariaLabel='特集'+(i+1)
  dot.classList.toggle('active',i===slide)
  dot.onclick=()=>banner(i)
  $('#dots').append(dot)
 })
}
$('.prev').onclick=()=>banner(slide-1)
$('.next').onclick=()=>banner(slide+1)
$('#feature').onclick=()=>show(banners[slide][3])
$('#favorites').onclick=()=>show(mode==='お気に入り'?'':'お気に入り')
$('form').onsubmit=e=>{e.preventDefault();show('検索結果')}
$('input').onsearch=()=>{if(!$('input').value)show('')}
$('#all').onclick=()=>show(mode?'':'すべて')
function show(next,scroll=true){
 mode=next
 if(mode!=='検索結果')$('input').value=''
 const query=$('input').value.trim().normalize('NFKC').toLowerCase().split(/\s+/)
 const fav=mode==='お気に入り'
 $('#favorites').classList.toggle('active',fav)
 Array.from($('nav').children).forEach((b,i)=>b.classList.toggle('active',cats[i]===(mode||'すべて')))
 $('h2').textContent=mode==='すべて'?'すべての商品':mode||'おすすめ商品'
 $('#all').firstChild.textContent=mode?'おすすめに戻る ':'すべて見る '
 const grid=$('#grid')
 grid.replaceChildren()
 products.forEach(([src,cat,title,desc])=>{
  if(fav?!saved.has(src):mode==='検索結果'?!query.every(q=>(cat+title+desc).normalize('NFKC').toLowerCase().includes(q)):mode&&mode!=='すべて'&&mode!==cat)return
  const card=document.createElement('div')
  card.innerHTML='<button class="product"><img alt=""><small></small><strong></strong></button><button class="heart">'+icon('heart')+'</button>'
  const [open,heart]=card.children
  open.children[0].src='images/'+src
  open.children[1].textContent=cat
  open.children[2].textContent=title
  heart.ariaLabel=title+'のお気に入り'
  heart.ariaPressed=String(saved.has(src))
  heart.onclick=()=>{
   if(saved.has(src))saved.delete(src)
   else saved.add(src)
   try{localStorage.yuushouShopping=JSON.stringify([...saved])}catch{}
   if(fav)show(mode,false)
   else heart.ariaPressed=String(saved.has(src))
  }
  open.onclick=()=>{
   $('dialog img').src='images/'+src
   $('dialog small').textContent=cat
   $('h3').textContent=title
   $('dialog p').textContent=desc
   $('dialog').showModal()
  }
  grid.append(card)
 })
 if(!products.length && !mode){grid.innerHTML='<div class="empty">商品はただいま準備中です。</div>'}
 if(!grid.children.length)grid.textContent=fav?'お気に入りの商品はありません。':'該当する商品はありません。'
 lucide.createIcons()
 if(scroll)$('#list').scrollIntoView()
}
$('dialog button').onclick=()=>$('dialog').close()
if(banners.length) banner(0)
else { $("#hero").hidden=true; $("#dots").hidden=true }
if(banners.length<2) document.querySelectorAll(".prev,.next,#dots").forEach(el=>el.hidden=true)
show('',false)
