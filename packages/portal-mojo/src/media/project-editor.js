// Browser-native entry used by both the React Portal and the My Maestro desktop shell.
// The host supplies session-bound API reads, file uploads, and authenticated media.
const BASE = "/api/fileman/media";
const clone = value => JSON.parse(JSON.stringify(value));
const idOf = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
export const projectWorkflows = Object.freeze([
  ["image", "Image project"], ["polish", "Polish a product video"], ["assemble", "Combine product clips"],
  ["promo", "Create a short promo"], ["explain", "Explain a screenshot"],
]);
export function newMediaDraft(kind) {
  return kind === "image" ? {version:1, kind, width:1024, height:1024, background:"#00000000", layers:[]}
    : {version:1, kind:"video", width:1280, height:720, background:"#101820", segments:[], layers:[]};
}
export function addMediaSource(draft, source) {
  const id = idOf(source.id), type = source.content_type || "";
  if (!id) throw new Error("Choose a project source first.");
  if (draft.kind === "image" && type.startsWith("image/")) {
    draft.layers.push({type:"image",source_id:id,x:0,y:0,width:draft.width,height:draft.height,fit:"contain"});
  } else if (draft.kind === "video" && /^(image|video)\//.test(type)) {
    const video = type.startsWith("video/");
    draft.segments.push({type:video?"video":"image",source_id:id,duration_ms:video?1000:3000,fit:"contain"});
  } else if (draft.kind === "video" && type.startsWith("audio/")) {
    draft.narration={source_id:id,volume:1};
  } else throw new Error("This source does not fit this project type.");
  return draft;
}
function element(tag, attrs={}, ...children) {
  const e=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs)) {
    if(v==null) continue;
    if(k.startsWith("on"))e.addEventListener(k.slice(2),v);
    else if(k==="className")e.className=v;
    else if(["value","checked","disabled","hidden","controls"].includes(k))e[k]=v;
    else e.setAttribute(k,String(v));
  }
  for(const child of children.flat(Infinity)) if(child!=null)e.append(child);
  return e;
}
const button=(label,click,props={})=>element("button",{type:"button",onclick:click,...props},label);
const label=(text,input)=>element("label",{},element("span",{},text),input);
const opt=(v,text)=>element("option",{value:v},text);
const input=(type,value,props={})=>element("input",{type,value,...props});
const select=(values,value)=>{const s=element("select",{},values.map(([v,t])=>opt(v,t)));s.value=String(value??"");return s;};
const titleOf = s => s.name || s.filename || `Source ${s.id}`;
const workflows = Object.fromEntries(projectWorkflows);
export function mountProjectEditor(host, settings) {
  const {request,readContent,uploadSource,pickSource,saveExport,generateSource,isCurrent=()=>true}=settings;
  const controller=new AbortController(), {signal}=controller;
  const root=element("section",{className:"mojo-media-editor","aria-label":"Media projects"});
  const body=element("div",{className:"mp-body"}), status=element("p",{className:"mp-status",role:"status","aria-live":"polite"});
  const work=element("fieldset",{className:"mp-work"},body);
  root.append(status,work);host.append(root);
  let project=null,draft=null,base=null,viewed=null,dirty=false,closed=false,busy=false,scope=idOf(settings.groupId);
  let files=[],workflow="image",timer=null,objectURLs=new Set(),serial=0,search="",offset=null,library=[];
  const active=()=>!closed&&!signal.aborted&&isCurrent();
  function check(){if(!active())throw new DOMException("Editor closed","AbortError");}
  const api=async(path,opts={})=>{check();const v=await request(BASE+path,{...opts,signal});check();return v;};
  const post=(path,data)=>api(path,{method:"POST",data});
  const action=(key,data)=>post("/project/"+project.id,{[key]:data});
  const notice=msg=>{if(active())status.textContent=msg;};
  function run(fn){return async()=>{if(!active()||busy)return;busy=true;work.disabled=true;notice("");try{await fn();}catch(e){if(active())notice(e.message||"Could not complete this action.");}finally{busy=false;if(active())work.disabled=false;}};}
  function clearPreview(){serial++;for(const url of objectURLs)URL.revokeObjectURL(url);objectURLs.clear();clearTimeout(timer);timer=null;}
  function resetView(){clearPreview();body.replaceChildren();}
  function setDirty(){dirty=true;notice("Unsaved changes");}
  function nameField(value){return input("text",value,{maxlength:120,required:"required",placeholder:"Name this project","aria-label":"Project name"});}
  function fieldNumber(word,value,fn,min=0,max=8192,step=1){const i=input("number",value,{min,max,step});i.addEventListener("input",()=>{if(i.value!==""&&i.validity.valid){fn(Number(i.value));setDirty();}});return label(word,i);}
  function fieldText(word,value,fn){const i=input("text",value,{maxlength:280});i.addEventListener("input",()=>{fn(i.value);setDirty();});return label(word,i);}
  function flag(word,value,fn){const i=input("checkbox","",{checked:!!value});i.addEventListener("change",()=>{fn(i.checked);setDirty();});return label(word,i);}
  const groups=(settings.groups||[]).filter(g=>idOf(g.id));
  function scopeInput(current){return select([["","Only me"],...groups.map(g=>[String(g.id),g.name])],current);}
  function clearState(){project=null;draft=null;base=null;viewed=null;dirty=false;files=[];}
  async function list(reset=true){
    if(reset){clearState();offset=0;library=[];}
    const data=await api("/project",{params:{scope:scope?"group":"personal",group_id:scope,offset:offset||0,limit:40,q:search}});
    library.push(...data.projects);offset=data.next_offset;
    paintList();
  }
  function paintList(){
    resetView();const title=nameField(""),kind=select(projectWorkflows,workflow),place=scopeInput(scope);
    place.addEventListener("change",run(async()=>{scope=idOf(place.value);await list();}));
    const filter=input("search",search,{"aria-label":"Find a media project",placeholder:"Find a project by name"});
    const rows=element("ul",{className:"mp-projects"});
    function showRows(){rows.replaceChildren();const matches=library.filter(p=>p.name.toLowerCase().includes(filter.value.trim().toLowerCase()));for(const p of matches)rows.append(element("li",{},button(p.name,run(()=>open(p.id))),element("small",{},p.kind==="image"?"Image":"Video")));if(!matches.length)rows.append(element("li",{},filter.value?"No matching projects on this page.":"No projects here yet."));}
    filter.addEventListener("input",()=>{search=filter.value;showRows();});showRows();
    const find=element("form",{onsubmit:e=>{e.preventDefault();run(()=>list())();}},filter,button("Search",run(()=>list())));
    const create=element("form",{className:"mp-create",onsubmit:e=>{e.preventDefault();run(async()=>{workflow=kind.value;const p=await post("/project",{name:title.value.trim(),kind:workflow==="image"?"image":"video",group_id:scope});await open(p.id);})();}},label("New project",title),label("Start with",kind),element("button",{type:"submit"},"Create project"));
    body.append(element("h2",{},"Media projects"),label("Location",place),find,rows);
    if(offset!=null)body.append(button("Load more projects",run(()=>list(false))));body.append(create);
  }
  async function open(id){const p=await api("/project/"+id);project=p;files=p.sources||[];base=p.head_revision_id||null;viewed=base;draft=clone(p.head_revision?.manifest||newMediaDraft(p.kind));dirty=false;paint();}
  async function save(){if(!dirty&&viewed)return viewed;let rev;try{rev=await action("save_revision",{base_revision_id:base,manifest:draft});}catch(e){if(e.status===409 && [e.message,e.code,e.errorCode,e.detail?.error,e.data?.error].includes("revision_conflict"))throw new Error("Someone saved a newer revision. Your draft is still here. Reload the latest version before saving again.");throw e;}base=rev.id;viewed=base;dirty=false;project.head_revision_id=base;notice("Revision saved.");return base;}
  async function reopen(){await open(project.id);notice("Latest revision loaded.");}
  async function add(s){if(!files.some(f=>f.id===s.id))files.push(s);addMediaSource(draft,s);setDirty();paint();}
  function reorder(array,i,step){if(i+step>=0&&i+step<array.length){[array[i],array[i+step]]=[array[i+step],array[i]];setDirty();paint();}}
  function remove(array,i){array.splice(i,1);setDirty();paint();}
  function overlayControls(layers,node,i){const props=[fieldNumber("X",node.x,v=>node.x=v),fieldNumber("Y",node.y,v=>node.y=v)];
    if(node.type==="text")props.push(fieldText("Caption",node.text,v=>node.text=v),fieldNumber("Font size",node.font_size||32,v=>node.font_size=v,8,256));
    else props.push(fieldNumber("Width",node.width,v=>node.width=v,1),fieldNumber("Height",node.height,v=>node.height=v,1));
    if(node.type!=="image")props.push(fieldText("Color",node.color||"#ffffff",v=>node.color=v));
    if(draft.kind==="video")props.push(fieldNumber("Show from (ms)",node.start_ms||0,v=>node.start_ms=v,0,120000),fieldNumber("Hide at (ms)",node.end_ms??"",v=>node.end_ms=v,1,120000));
    return element("details",{},element("summary",{},node.type==="text"?node.text:node.type==="rect"?"Highlight":"Image layer"),element("div",{className:"mp-fields"},props),node.type==="image"?cropBox(node):null,button("Move up",()=>reorder(layers,i,-1)),button("Move down",()=>reorder(layers,i,1)),button("Remove layer",()=>remove(layers,i)));}
  function overlays(layers,heading="Captions and layers"){const next=(type)=>{layers.push(type==="text"?{type,text:"Your headline",x:8,y:8,font_size:32,color:"#ffffff"}:{type:"rect",x:0,y:0,width:Math.min(160,draft.width),height:Math.min(80,draft.height),color:"#ffbc34",stroke_width:3});setDirty();paint();};
    return element("section",{},element("h3",{},heading),layers.map((n,i)=>overlayControls(layers,n,i)),button("Add caption",()=>next("text")),button("Highlight a feature",()=>next("rect")));}
  function cropBox(n){
    const b=element("details",{},element("summary",{},"Crop source"));
    let c=n.crop||{x:0,y:0,width:Math.min(320,draft.width),height:Math.min(200,draft.height)};
    for(const key of ["x","y","width","height"])b.append(fieldNumber(key,c[key],v=>{c={...c,[key]:v};n.crop=c;},key==="width"||key==="height"?1:0));
    b.append(button("Clear crop",()=>{delete n.crop;setDirty();paint();}));return b;
  }
  function timeline(){const seq=draft.segments;return element("section",{},element("h3",{},"Scene order"),!seq.length?element("p",{},"Add a clip or still image to start your video."):null,seq.map((s,i)=>{
    const fit=select([["contain","Fit entire frame"],["cover","Fill frame"]],s.fit||"contain");fit.onchange=()=>{s.fit=fit.value;setDirty();};
    return element("details",{open:"open"},element("summary",{},`${i+1}. ${files.find(f=>f.id===s.source_id)?.name||s.type}`),
      element("div",{className:"mp-fields"},fieldNumber("Duration (s)",s.duration_ms/1000,v=>s.duration_ms=Math.round(v*1000),0.1,120,0.1),s.type==="video"?fieldNumber("Start in clip (s)",(s.start_ms||0)/1000,v=>s.start_ms=Math.round(v*1000),0,600,0.1):null,label("Framing",fit),s.type==="video"?flag("Mute original audio",s.mute,v=>s.mute=v):null),
      cropBox(s),overlays(s.layers||(s.layers=[]),"Scene captions and layers"),button("Move earlier",()=>reorder(seq,i,-1)),button("Move later",()=>reorder(seq,i,1)),button("Remove scene",()=>remove(seq,i)));}));}
  async function showOutput(r, node){const tick=serial;if(!r.content_url||!readContent)return;const blob=await readContent(r.content_url,signal);check();if(tick!==serial)return;const url=URL.createObjectURL(blob);objectURLs.add(url);const media=project.kind==="video"?element("video",{controls:true,src:url,preload:"metadata"}):element("img",{alt:project.name,src:url});node.replaceChildren(media,element("a",{href:url,download:project.name+(project.kind==="video"?".mp4":".png")},"Download export"));}
  function exportView(){const out=element("div",{className:"mp-preview"}), stage=element("section",{},element("h3",{},"Export preview"),out);
    const r=(project.renders||[]).find(r=>Number(r.revision_id)===Number(viewed));if(!r){out.textContent="Export this revision to preview the finished media.";return stage;}
    const done=!!r.content_url;
    out.append(done?button("Open finished export",run(()=>showOutput(r,out))):element("span",{},r.status==="failed"?"Export failed. Check the sources and try again.":"Rendering this revision…"));
    if(!done&&r.status!=="failed"){const watch=async()=>{if(!active()||!project||!out.isConnected)return;try{const latest=await api("/render/"+r.id);if(!out.isConnected)return;Object.assign(r,latest);if(r.content_url||r.status==="failed"){stage.replaceWith(exportView());return;}timer=setTimeout(watch,2000);}catch(e){notice(e.message);}};timer=setTimeout(watch,1500);}
    if(done)stage.append(...[placeExport(r,project)].filter(Boolean));return stage;}
  function generationTools(p){
    if(!generateSource||p.can_write===false)return null;
    const video=p.kind==="video",choices=[["","No reference"],...files.filter(f=>/^(image|video)\//.test(f.content_type||"")).map(f=>[f.id,titleOf(f)])];
    const ref=select(choices,""),prompt=element("textarea",{rows:3,maxlength:3000,placeholder:video?"A slow pan across the product":"Describe the new image or the change"}),agree=input("checkbox","");
    const alpha=input("checkbox","");
    return element("details",{},element("summary",{},"Create with Google"),label("Instruction",prompt),label("Send this source",ref),
      !video?label("Transparent PNG",alpha):null,label("Send this instruction and selected media to Google for paid processing",agree),
      button(video?"Generate 5-second clip":"Generate image",run(async()=>{
        if(!agree.checked||!prompt.value.trim())throw new Error("Enter an instruction and choose to send it to Google.");
        const f=files.find(v=>v.id===Number(ref.value));
        const op=video?(f?.content_type==="video/mp4"?"edit_video":"generate_video"):(f?"edit_image":"generate_image");
        const result=await generateSource({project:p.id,operation:op,prompt:prompt.value.trim(),source:f?.id??null,transparent:alpha.checked,request_id:crypto.randomUUID(),consent:"google-project-media-v1"},signal);
        await add(result);notice("Generated media added to your draft.");
      })));
  }
  function walkthroughTools(p){
    if(!p.can_draft_walkthrough||p.kind!=="video"||p.can_write===false)return null;
    const sources=files.filter(f=>["image/png","image/jpeg","image/webp"].includes(f.content_type));
    if(!sources.length)return element("p",{},"Add a screenshot to draft an editable walkthrough.");
    const source=select(sources.map(f=>[f.id,titleOf(f)]),sources[0].id),agree=input("checkbox","");
    const review=element("div",{className:"mp-guide-review","aria-live":"polite"});
    const command=button("Draft walkthrough",run(async()=>{
      if(!agree.checked)throw new Error("Choose to send the selected screenshot to the configured AI service first.");
      review.replaceChildren();
      const id=Number(source.value);
      const result=await post("/walkthrough/"+p.id,{source_id:id,request_id:crypto.randomUUID(),consent:"screenshot-walkthrough-v1"});
      if(result.project_id!==p.id||result.source_id!==id||result.manifest?.kind!=="video"||!result.manifest.segments?.length)throw new Error("The walkthrough draft could not be opened.");
      const proposal=result.manifest;
      const lines=[...proposal.segments.flatMap(scene=>scene.layers||[]),...(proposal.layers||[])].filter(l=>l.type==="text").map(l=>element("li",{},l.text));
      review.append(element("h4",{},"Review suggested captions"),element("ol",{},lines),
        element("p",{},"Applying replaces the scenes and layers in your current draft. Your saved revisions are kept."),
        button("Apply to my draft",()=>{draft=clone(proposal);setDirty();paint();notice("Walkthrough applied to your draft. Review the scenes, then save a revision.");}),
        button("Discard suggestion",()=>{review.replaceChildren();notice("Suggestion discarded.");}));
    }));
    return element("details",{},element("summary",{},"Explain a screenshot with AI"),label("Original screenshot",source),
      label("Send this screenshot to the configured AI service for paid processing",agree),command,review);
  }
  function placeExport(r,p){
    if(!saveExport||p.can_write===false||!groups.length)return null;
    const dest=select(groups.map(g=>[g.id,g.name]),p.group_id||groups[0].id);
    const folder=input("text","",{placeholder:"Workspace root"});
    return element("details",{},element("summary",{},"Save exported file to workspace"),label("Workspace",dest),label("Folder",folder),button("Save export to Files",run(async()=>{
      await saveExport({project:p.id,render:r.id,group:Number(dest.value),folder:folder.value.trim()},signal);notice("Export saved in workspace Files.");
    })));
  }
  function paint(){
    resetView();const p=project,group=p.group_id,heading=element("h2",{},p.name);const tools=element("div",{className:"mp-actions"});
    tools.append(button("All projects",run(async()=>{if(dirty&&!confirm("Discard unsaved changes?"))return;scope=group;search="";await list();})),button("Save revision",run(async()=>{await save();paint();})),button("Export "+(p.kind==="image"?"PNG":"MP4"),run(async()=>{const rid=await save();const r=await action("request_render",{revision_id:rid,preset:p.kind==="image"?"image_png_v1":"video_mp4_v1"});p.renders=[r,...(p.renders||[]).filter(o=>o.id!==r.id)];paint();})));
    const picker=input("file","",{accept:p.kind==="image"?"image/png,image/jpeg,image/webp":"image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,audio/wav,audio/mpeg,audio/mp4,audio/aac,audio/flac,audio/ogg,audio/webm"});
    picker.onchange=run(async()=>{if(picker.files[0])await add(await uploadSource(p.id,picker.files[0],signal));});
    const sourceList=element("div",{className:"mp-sources"},element("h3",{},"Sources"),element("p",{},group?"Selected files are available to members of this workspace.":"Sources stay in your private project."),uploadSource?label("Add a local file",picker):null);
    if(workflow!=="image" && p.kind==="video")sourceList.append(element("p",{},{
      polish:"Choose the product clip, then set its start, duration, framing and audio.",
      assemble:"Add your product clips, then move the scenes into story order.",
      promo:"Start with a product still or clip. Add a headline, then time the call to action for the final scene.",
      explain:"Use the original screenshot as a still. Add timed outlines, captions and a narration track."
    }[workflow]));
    if(group&&pickSource)sourceList.append(button("From workspace Files…",run(async()=>{const f=await pickSource(group,signal);if(f)await add(await action("add_source",{file_id:f.id}));})));
    for(const s of files)sourceList.append(button((s.content_type||"").startsWith("audio/")?"Use narration: "+titleOf(s):"Use "+titleOf(s),()=>{try{addMediaSource(draft,s);setDirty();paint();}catch(e){notice(e.message);}}));
    const details=element("details",{},element("summary",{},"Project settings and version history"));
    const name=nameField(p.name);details.append(label("Project name",name),button("Rename",run(async()=>{const v=await action("rename",{name:name.value});p.name=v.name;paint();})),
      fieldNumber("Canvas width",draft.width,v=>draft.width=v,1,4096),fieldNumber("Canvas height",draft.height,v=>draft.height=v,1,4096),
      fieldText("Background",draft.background||"#00000000",v=>draft.background=v),button("Reload latest revision",run(async()=>{if(!dirty||confirm("Discard your unsaved draft and load the latest revision?"))await reopen();})),
      button("Show revision history",run(async()=>{const h=await api("/revision",{params:{project_id:p.id,limit:40}});const nav=element("div",{});for(const rev of h.revisions||[]){nav.append(button("Open revision "+rev.number,run(async()=>{if(dirty&&!confirm("Discard unsaved changes?"))return;const old=await api("/revision/"+rev.id);draft=clone(old.manifest);viewed=old.id;dirty=false;paint();notice("Viewing revision "+old.number+".");})));}details.append(nav);})));
    if(viewed&&viewed!==base&&p.can_write!==false)details.append(button("Restore as a new revision",run(async()=>{dirty=true;await save();paint();})));
    if(p.can_delete)details.append(button("Delete project…",run(async()=>{if(!confirm("Delete this project, all of its revisions, and its saved sources and exports? Other workspace copies are kept."))return;await action("delete",true);await list();notice("Project deleted.");})));
    if(groups.length){const dest=select(groups.map(g=>[g.id,g.name]),groups[0].id);details.append(label("Destination workspace",dest),element("p",{},"The copy includes this revision’s sources and edits. Your private chat stays private."),button("Save a workspace copy",run(async()=>{const rid=await save();const cp=await action("copy_revision",{revision_id:rid,group_id:Number(dest.value),name:p.name});scope=cp.group_id;await open(cp.id);notice("Workspace copy saved.");})));}
    body.append(heading,element("p",{className:"mp-byline"},group?"Workspace project":"Private project"," · ",p.kind==="image"?"Image":"Video"),tools,exportView(),sourceList,p.kind==="video"?timeline():element("span",{}),overlays(draft.layers||(draft.layers=[])),details);
    const guide=walkthroughTools(p);if(guide)body.append(guide);
    const gen=generationTools(p);if(gen)body.append(gen);
    if(draft.narration){body.append(element("p",{},"Narration from "+(files.find(f=>f.id===draft.narration.source_id)?.name||"audio"),p.can_write===false?null:button("Remove narration",()=>{delete draft.narration;setDirty();paint();})));}
    if(p.can_write===false){
      const actions=[...body.querySelectorAll("button")];for(const b of actions){if(!["All projects","Show revision history","Open finished export","Reload latest revision"].includes(b.textContent))b.disabled=true;}
      for(const field of body.querySelectorAll("input,textarea,select"))field.disabled=true;
      notice("You can view and download this project.");
    }
  }
  async function start(){if(settings.projectId)return open(settings.projectId);
    if(settings.initialFile){const f=settings.initialFile;const p=await post("/project",{name:titleOf(f),kind:(f.content_type||"").startsWith("video/")?"video":"image",group_id:scope});await open(p.id);try{await add(await action("add_source",{file_id:f.id}));}catch(e){if(active()&&[400,404,413,415,422].includes(e.status)){await action("delete",true);await list();}throw e;}await save();return reopen();}
    return list();}
  const ready=run(start)();
  return {ready,destroy(){closed=true;controller.abort();clearPreview();root.remove();},hasChanges:()=>dirty};
}
