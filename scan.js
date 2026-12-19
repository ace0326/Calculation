// Keep quantity tokens out of the price candidates, including unit prices.
function parseLabel(raw) {
  const text = raw.normalize('NFKC').replace(/(\d)\s*[。．]\s*(\d)/g,'$1.$2')
    .replace(/(\d),(?=\d{3}(?:\D|$))/g,'$1').replace(/(\d),(\d{1,2})(?!\d)/g,'$1.$2')
    .replace(/(\d) *\. *(\d)/g,'$1.$2')
  const sizes = new Map(), prices = new Map()
  const aliases = {公克:'g',克:'g',公斤:'kg',千克:'kg',毫升:'ml',公升:'L',升:'L',l:'L',cc:'ml',gd:'g',mi:'ml',m1:'ml'}
  for (const line of text.split('\n')) {
    const rest = line.replace(/([\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g,'$1')
      .replace(/(\d+(?:\.\d+)?)\s*(公斤|千克|公克|克|毫升|公升|升|(?:kg|gd?|m[il1]|cc|l)(?![a-z]))/gi,
      (token,n,u,index) => {
        u=u.toLowerCase()
        const unit=aliases[u]||u
        if (+n>0 && !/[/每]\s*$/.test(line.slice(0,index))) sizes.set(n+unit,{size:n,unit})
        return ' # '
      })
    for (const match of rest.matchAll(/\d+(?:\.\d+)?/g)) {
      const n=match[0], before=rest.slice(0,match.index), after=rest.slice(match.index+n.length)
      if (!(+n>0) || +n>=1000000 || /[x×*/]\s*$/i.test(before) ||
          /^\s*(?:%|件|包|入|瓶|折|[x×*]|\/\s*#)/i.test(after)) continue
      const currency= /[¥$元]\s*$/.test(before) || /^\s*元/.test(after)
      const score=(currency?4:0)+(n.includes('.')?2:0)+(/(?:特價|售價|優惠價)\s*[:¥$ ]*$/.test(before)?6:0)
      if(score || /^\s*\d{1,5}\s*#?\s*$/.test(rest)) prices.set(n,Math.max(score,prices.get(n)||0))
    }
  }
  return {prices:[...prices.keys()].sort((a,b)=>prices.get(b)-prices.get(a)),sizes:[...sizes.values()]}
}

let scanWorker, scanSession=0
async function getWorker() {
  if (!window.Tesseract) await new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.src='./ocr/tesseract.min.js'
    script.onload=resolve
    script.onerror=reject
    document.head.append(script)
  })
  const base=new URL('./ocr/',location.href).href
  const worker=await Tesseract.createWorker(['chi_tra','eng'],1,{
    workerPath:base+'worker.min.js',workerBlobURL:false,
    corePath:base+'tesseract-core-lstm.wasm.js',langPath:base.slice(0,-1),
    cacheMethod:'none',errorHandler:err=>console.warn('OCR',err)
  })
  await worker.setParameters({tessedit_pageseg_mode:'11'})
  return worker
}

async function drawPhoto(file,canvas) {
  const image=new Image()
  image.src=URL.createObjectURL(file)
  try {
    await image.decode()
    const scale=Math.min(2,1600/Math.max(image.naturalWidth,image.naturalHeight))
    canvas.width=Math.round(image.naturalWidth*scale)
    canvas.height=Math.round(image.naturalHeight*scale)
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='white'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(image,0,0,canvas.width,canvas.height)
  } finally {URL.revokeObjectURL(image.src)}
}

function openScanner(index) {
  const dialog=$('#scanner'), review=$('#review'), photo=$('#photo'), status=$('#progress')
  const price=$('#scanPrice'), size=$('#scanSize'), unit=$('#scanUnit'), choices=$('#choices')
  const original=rows[index]
  const session=++scanSession
  const active=()=>dialog.open && session===scanSession
  $('#scanTitle').textContent='商品 '+letter(index)+' · 拍照辨識'
  status.textContent='首次辨識需連網下載約 9 MB 的辨識工具。'
  const busy=value=>{$('#take').disabled=$('#pick').disabled=value}
  busy(false)
  review.hidden=photo.hidden=true
  $('#closeScan').onclick=()=>dialog.close()
  dialog.onclose=()=>{photo.width=photo.height=0;review.reset();choices.replaceChildren()}
  $('#take').onclick=()=>$('#camera').click()
  $('#pick').onclick=()=>$('#album').click()
  function candidate(label,choose) {
    const button=document.createElement('button')
    button.type='button'
    button.textContent=label
    button.onclick=choose
    choices.append(button)
  }
  function validate() {
    $('#apply').disabled=!(+price.value>0 || +size.value>0) ||
      [price,size].some(el=>el.validity.badInput || (el.value && !(+el.value>0)))
  }
  review.oninput=validate
  review.onsubmit=e=>{
    e.preventDefault()
    if($('#apply').disabled)return
    remember()
    rows[index]={...original}
    if(price.value)rows[index].price=price.value
    if(size.value)Object.assign(rows[index],{size:size.value,unit:unit.value})
    dialog.close()
    render()
  }
  $('#camera').onchange=$('#album').onchange=async e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(!file)return
    busy(true)
    review.hidden=photo.hidden=true
    choices.replaceChildren()
    price.value=size.value=''
    unit.value=original.unit
    status.textContent='正在讀取照片…'
    let timeout
    try {
      const canvas=document.createElement('canvas')
      await drawPhoto(file,canvas)
      if(!active())return
      photo.width=canvas.width
      photo.height=canvas.height
      photo.getContext('2d').drawImage(canvas,0,0)
      photo.hidden=false
      status.textContent='正在辨識，首次載入需要一點時間…'
      const engine=scanWorker ||= getWorker()
      const {prices,sizes}=await Promise.race([
        engine.then(async worker=>{
          const first=parseLabel((await worker.recognize(canvas)).data.text)
          if(!active() || (first.prices.length && first.sizes.length))return first
          status.textContent='正在核對價格和單位…'
          const smaller=document.createElement('canvas')
          smaller.width=Math.round(canvas.width/2)
          smaller.height=Math.round(canvas.height/2)
          smaller.getContext('2d').drawImage(canvas,0,0,smaller.width,smaller.height)
          const retry=parseLabel((await worker.recognize(smaller)).data.text)
          return {prices:first.prices.length?first.prices:retry.prices,
                  sizes:first.sizes.length?first.sizes:retry.sizes}
        }),
        new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('timeout')),60000)})
      ])
      if(!active())return
      if(prices.length===1)price.value=prices[0]
      else for(const n of prices.slice(0,8))candidate('¥'+n,()=>{price.value=n;validate()})
      if(sizes.length===1){size.value=sizes[0].size;unit.value=sizes[0].unit}
      else for(const s of sizes.slice(0,8))candidate(s.size+' '+s.unit,()=>{size.value=s.size;unit.value=s.unit;validate()})
      status.textContent=(choices.childElementCount?'請點選正確的數值，或手動輸入。':
        price.value&&size.value?'請核對價格、淨含量和單位，可直接修改。':'未能辨識全部資料，請補填或重拍。')+'空白欄位會保留原值。'
    } catch(error) {
      if(!active())return
      if(!photo.hidden){
        scanWorker?.then(w=>w.terminate()).catch(()=>{})
        scanWorker=null
      }
      status.textContent=photo.hidden?'無法讀取照片，請改用 JPG 或 PNG。':'辨識未完成，請檢查網路後重試，或手動輸入。空白欄位會保留原值。'
    } finally {
      clearTimeout(timeout)
      if(active()){busy(false);review.hidden=false;validate()}
    }
  }
  dialog.showModal()
}
