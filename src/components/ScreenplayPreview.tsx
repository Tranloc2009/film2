import React,{useMemo,useState} from 'react';
import {castLibrary,locationsLibrary} from '../assets.ts';
import type {Story} from '../schema.ts';
import type {GeminiUsage,GeneratedStoryResult} from '../story.ts';

const beatLabels:Record<Story['scenes'][number]['beat'],string>={
  hook:'HOOK MỞ MÀN',
  setup:'THIẾT LẬP',
  escalation:'CAO TRÀO',
  reveal:'TIẾT LỘ',
  ending:'KẾT THÚC',
};

const shotLabels:Record<Story['scenes'][number]['shot'],string>={
  establishing:'Toàn cảnh mở',
  wide:'Toàn cảnh',
  medium:'Trung cảnh',
  close:'Cận cảnh',
  extreme:'Đặc tả',
  'over-shoulder':'Qua vai',
  pov:'Góc nhìn POV',
};

const moveLabels:Record<Story['scenes'][number]['move'],string>={
  hold:'Giữ máy',
  'dolly-in':'Tiến vào',
  'dolly-out':'Lùi ra',
  pan:'Quét ngang',
  tilt:'Lia dọc',
  track:'Bám theo',
  shake:'Rung nhẹ',
  focus:'Đổi nét',
  dutch:'Khung nghiêng',
  reveal:'Mở chi tiết',
  'slow-zoom':'Zoom chậm',
};

const lightLabels:Record<Story['scenes'][number]['light'],string>={
  night:'Đêm',
  day:'Ngày',
  neon:'Neon',
  flicker:'Chớp tắt',
  window:'Ánh cửa sổ',
  phone:'Ánh điện thoại',
};

const weatherLabels:Record<Story['scenes'][number]['weather'],string>={
  clear:'Trời quang',
  rain:'Mưa',
  fog:'Sương mù',
};

const musicLabels:Record<Story['scenes'][number]['music'],string>={
  tense:'Nhạc căng thẳng',
  soft:'Nhạc lắng',
  none:'Không nhạc',
};

const actionLabels:Record<Story['scenes'][number]['actors'][number]['action'],string>={
  idle:'Đứng yên',
  walk:'Đi bộ',
  run:'Chạy',
  'look-left':'Nhìn trái',
  'look-right':'Nhìn phải',
  turn:'Quay người',
  blink:'Chớp mắt',
  talk:'Nói',
  reach:'Vươn tay',
  'pick-up':'Nhặt vật',
  'hold-phone':'Cầm điện thoại',
  'read-message':'Đọc tin nhắn',
  'open-door':'Mở cửa',
  knock:'Gõ cửa',
  sit:'Ngồi',
  stand:'Đứng lên',
  'step-back':'Lùi lại',
  shock:'Giật mình',
  fear:'Sợ hãi',
  fall:'Ngã',
  point:'Chỉ tay',
  gesture:'Ra hiệu',
};

const emotionLabels:Record<Story['scenes'][number]['actors'][number]['expression'],string>={
  neutral:'Bình thường',
  happy:'Vui',
  sad:'Buồn',
  afraid:'Sợ hãi',
  alarm:'Hoảng hốt',
  doubt:'Nghi ngờ',
  angry:'Tức giận',
  surprised:'Bất ngờ',
  confused:'Bối rối',
  tense:'Căng thẳng',
};

const soundLabels:Record<Story['scenes'][number]['sounds'][number],string>={
  step:'Bước chân',
  door:'Tiếng cửa',
  knock:'Gõ cửa',
  ping:'Thông báo',
  rain:'Tiếng mưa',
  wind:'Tiếng gió',
  heart:'Nhịp tim',
  rise:'Âm căng tăng dần',
  impact:'Chấn động',
  room:'Tiếng phòng',
  elevator:'Thang máy',
  cut:'Cắt cảnh',
};

function formatUsage(usage?:GeminiUsage){
  if(!usage)return null;
  const parts:string[]=[];
  if(usage.inputTokens!==undefined)parts.push(`Vào: ${usage.inputTokens.toLocaleString('vi-VN')}`);
  if(usage.outputTokens!==undefined)parts.push(`Ra: ${usage.outputTokens.toLocaleString('vi-VN')}`);
  if(usage.totalTokens!==undefined)parts.push(`Tổng: ${usage.totalTokens.toLocaleString('vi-VN')} token`);
  return parts.length?parts.join(' · '):null;
}

export type ScreenplayPreviewProps={
  draft:GeneratedStoryResult;
  story:Story;
  targetSeconds:number;
  busy:boolean;
  regenerating:boolean;
  renderReady:boolean;
  onChangeStory:(next:Story)=>void;
  onApprove:()=>void;
  onRegenerate:()=>void;
  onDiscard:()=>void;
};

export function ScreenplayPreview({
  draft,
  story,
  targetSeconds,
  busy,
  regenerating,
  renderReady,
  onChangeStory,
  onApprove,
  onRegenerate,
  onDiscard,
}:ScreenplayPreviewProps){
  const [expandedScenes,setExpandedScenes]=useState<Record<string,boolean>>(()=>{
    const init:Record<string,boolean>={};
    for(const scene of story.scenes)init[scene.id]=true;
    return init;
  });
  const [confirmRegen,setConfirmRegen]=useState(false);

  const totalSeconds=useMemo(
    ()=>story.scenes.reduce((sum,scene)=>sum+scene.seconds,0),
    [story.scenes],
  );

  const twistByScene=useMemo(()=>{
    const map=new Map<string,{index:number;twist:Story['twists'][number]}>();
    story.twists.forEach((twist,index)=>map.set(twist.scene,{index:index+1,twist}));
    return map;
  },[story.twists]);

  const cluesByScene=useMemo(()=>{
    const map=new Map<string,number[]>();
    story.twists.forEach((twist,index)=>{
      for(const clueId of twist.clueScenes){
        const list=map.get(clueId)??[];
        list.push(index+1);
        map.set(clueId,list);
      }
    });
    return map;
  },[story.twists]);

  const protagonist=useMemo(()=>{
    const counts=new Map<string,number>();
    for(const scene of story.scenes){
      for(const actor of scene.actors){
        counts.set(actor.id,(counts.get(actor.id)??0)+1);
      }
    }
    const top=[...counts.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0];
    if(!top)return 'Chưa xác định';
    const info=castLibrary[top as keyof typeof castLibrary];
    return info?`${info.name} (${top})`:top;
  },[story.scenes]);

  const checks=useMemo(()=>{
    const ids=story.scenes.map(s=>s.id);
    const hasHook=story.scenes[0]?.beat==='hook';
    const hasEnding=story.scenes.at(-1)?.beat==='ending';
    const twistsOrdered=story.twists.length>=2&&story.twists.every((t,i)=>{
      const idx=ids.indexOf(t.scene);
      const prevIdx=i>0?ids.indexOf(story.twists[i-1].scene):-1;
      return idx>0&&idx>prevIdx&&t.clueScenes.every(c=>ids.slice(0,idx).includes(c));
    });
    const durationOk=Math.abs(totalSeconds-targetSeconds)<=5;
    const spokenOk=story.scenes.some(s=>s.narration.trim()||s.dialogue.length>0);
    return [
      {label:'Hook mở đầu',ok:hasHook,detail:hasHook?'Có beat hook':'Thiếu beat hook'},
      {label:'Cú twist & manh mối',ok:twistsOrdered,detail:`${story.twists.length} cú twist đúng thứ tự`},
      {label:'Thời lượng dự kiến',ok:durationOk,detail:`${totalSeconds.toFixed(1)}s / mục tiêu ${targetSeconds}s`},
      {label:'Kết thúc trọn vẹn',ok:hasEnding,detail:hasEnding?'Có beat ending':'Thiếu beat ending'},
      {label:'Lời kể & thoại',ok:spokenOk,detail:`${draft.quality.narratedScenes}/${story.scenes.length} cảnh có tiếng`},
      {label:'Khả thi dựng hình',ok:draft.quality.visualFeasibility>=60,detail:`${draft.quality.visualFeasibility}/100`},
    ];
  },[story,totalSeconds,targetSeconds,draft.quality]);

  const updateScene=(sceneIndex:number,patch:Partial<Story['scenes'][number]>)=>{
    onChangeStory({
      ...story,
      scenes:story.scenes.map((scene,index)=>index===sceneIndex?{...scene,...patch}:scene),
    });
  };

  const toggleScene=(id:string)=>{
    setExpandedScenes(prev=>({...prev,[id]:!(prev[id]??true)}));
  };

  const toggleAll=(open:boolean)=>{
    const next:Record<string,boolean>={};
    for(const scene of story.scenes)next[scene.id]=open;
    setExpandedScenes(next);
  };

  const usageText=formatUsage(draft.usage);

  return (
    <section className="panel screenplay-preview" aria-label="Xem trước kịch bản Gemini">
      <div className="preview-header">
        <div>
          <div className="preview-kicker">
            <span className="status-pill verified">Bản nháp từ Gemini</span>
            <span className="meta-chip">{draft.model}</span>
            <span className="meta-chip">{draft.cached?'Tái sử dụng cache':'Vừa tạo mới'}</span>
            {usageText&&<span className="meta-chip">{usageText}</span>}
          </div>
          <label className="title-edit-field">
            <span className="sr-only">Tiêu đề phim</span>
            <input
              className="preview-title-input"
              value={story.title}
              maxLength={90}
              onChange={e=>onChangeStory({...story,title:e.target.value})}
              aria-label="Tiêu đề kịch bản"
            />
          </label>
          <p className="preview-subtitle">
            {story.scenes.length} cảnh · {totalSeconds.toFixed(1)} giây dự kiến · {story.twists.length} cú twist · {story.language==='vi'?'Tiếng Việt':'English'}
          </p>
        </div>
        <button type="button" className="secondary" disabled={busy||regenerating} onClick={onDiscard}>
          Đóng bản nháp
        </button>
      </div>

      <div className="story-summary-grid">
        <div className="summary-card">
          <small>TÓM TẮT CỐT TRUYỆN</small>
          <p>{story.premise}</p>
        </div>
        <div className="summary-card">
          <small>NHÂN VẬT CHÍNH & ĐỘNG CƠ</small>
          <p><strong>{protagonist}</strong></p>
          <p>{story.goal||'Chưa ghi rõ động cơ.'}</p>
        </div>
        <div className="summary-card">
          <small>BÍ ẨN TRUNG TÂM</small>
          <p>{story.mystery||'Chưa ghi rõ bí ẩn trung tâm.'}</p>
        </div>
      </div>

      <div className="preview-section">
        <div className="preview-section-head">
          <h3>Kiểm tra chất lượng kịch bản</h3>
          <small>{draft.quality.method}</small>
        </div>
        <div className="quality-checks">
          {checks.map(check=>(
            <div key={check.label} className={'quality-item '+(check.ok?'ok':'warn')}>
              <i aria-hidden="true"/>
              <div>
                <strong>{check.label}</strong>
                <small>{check.detail}</small>
              </div>
            </div>
          ))}
        </div>
        {draft.warnings.length>0&&(
          <div className="callout compact">
            <div>
              <b>Lưu ý trước khi duyệt</b>
              <p>{draft.warnings.join(' ')}</p>
            </div>
          </div>
        )}
      </div>

      <div className="preview-section">
        <div className="preview-section-head">
          <h3>Cấu trúc cú twist ({story.twists.length})</h3>
          <small>Mỗi cú twist đều có manh mối xuất hiện ở cảnh trước</small>
        </div>
        <div className="twist-list">
          {story.twists.map((twist,idx)=>(
            <article key={twist.scene+'-'+idx} className="twist-card">
              <div className="twist-head">
                <span className="twist-badge">TWIST #{idx+1}</span>
                <strong>Tiết lộ ở {twist.scene}</strong>
                <span className="clue-list">Manh mối: {twist.clueScenes.join(', ')}</span>
              </div>
              <div className="twist-grid">
                <div>
                  <small>Khán giả tưởng</small>
                  <p>{twist.belief}</p>
                </div>
                <div>
                  <small>Sự thật</small>
                  <p>{twist.truth}</p>
                </div>
                <div>
                  <small>Liên kết nhân quả</small>
                  <p>{twist.cause}</p>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>

      <div className="preview-section">
        <div className="preview-section-head">
          <h3>Phân cảnh & chỉnh sửa lời thoại ({story.scenes.length} cảnh)</h3>
          <div className="inline-actions">
            <button type="button" className="link-btn" onClick={()=>toggleAll(true)}>Mở tất cả</button>
            <button type="button" className="link-btn" onClick={()=>toggleAll(false)}>Thu gọn</button>
          </div>
        </div>

        <div className="scene-cards">
          {story.scenes.map((scene,index)=>{
            const loc=locationsLibrary[scene.location];
            const twistHit=twistByScene.get(scene.id);
            const clueHits=cluesByScene.get(scene.id);
            const isOpen=expandedScenes[scene.id]??true;
            return (
              <article key={scene.id} className={'scene-card'+(twistHit?' has-twist':'')}>
                <div className="scene-card-top">
                  <div
                    className="scene-thumb"
                    style={{
                      background:`linear-gradient(155deg, ${loc.accent}33 0%, #141322 72%)`,
                      borderColor:`${loc.accent}55`,
                    }}
                    aria-hidden="true"
                  >
                    <span className="scene-num">#{index+1}</span>
                    <span className="scene-loc-dot" style={{background:loc.accent}}/>
                    <small>{loc.name}</small>
                  </div>

                  <div className="scene-card-meta">
                    <div className="scene-markers">
                      <span className="scene-id-tag">{scene.id}</span>
                      <span className={'beat-tag beat-'+scene.beat}>{beatLabels[scene.beat]}</span>
                      <span className="duration-tag">{scene.seconds.toFixed(1)} giây</span>
                      {twistHit&&<span className="twist-marker">TWIST #{twistHit.index}</span>}
                      {clueHits&&clueHits.length>0&&(
                        <span className="clue-marker">MANH MỐI → TWIST #{clueHits.join(', #')}</span>
                      )}
                    </div>

                    <p className="scene-visual-desc">
                      {scene.visual||`Bối cảnh ${loc.name} · ${shotLabels[scene.shot]} · ${moveLabels[scene.move]}`}
                    </p>

                    <div className="scene-tech-row">
                      <span>{shotLabels[scene.shot]} · {moveLabels[scene.move]}</span>
                      <span>Ánh sáng: {lightLabels[scene.light]} · {weatherLabels[scene.weather]}</span>
                      <span>{musicLabels[scene.music]}{scene.sounds.length?` · Âm thanh: ${scene.sounds.map(s=>soundLabels[s]??s).join(', ')}`:''}</span>
                    </div>

                    {scene.actors.length>0&&(
                      <div className="scene-actors">
                        {scene.actors.map((actor,aIdx)=>(
                          <span key={actor.id+'-'+aIdx} className="actor-chip">
                            {castLibrary[actor.id].name}: {actionLabels[actor.action]??actor.action} ({emotionLabels[actor.expression]??actor.expression})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className="secondary scene-toggle"
                    aria-expanded={isOpen}
                    onClick={()=>toggleScene(scene.id)}
                  >
                    {isOpen?'Thu gọn':'Sửa lời'}
                  </button>
                </div>

                {isOpen&&(
                  <div className="scene-editor">
                    <label className="field">
                      <span>Lời kể cảnh {index+1}</span>
                      <textarea
                        rows={2}
                        maxLength={440}
                        value={scene.narration}
                        onChange={e=>updateScene(index,{narration:e.target.value})}
                        placeholder="Nhập lời kể cho cảnh này (để trống nếu chỉ có lời thoại)"
                      />
                    </label>
                    {scene.dialogue.map((line,dIdx)=>(
                      <label key={scene.id+'-dlg-'+dIdx} className="field">
                        <span>Thoại · {castLibrary[line.speaker].name} ({line.speaker})</span>
                        <textarea
                          rows={2}
                          maxLength={260}
                          value={line.text}
                          onChange={e=>updateScene(index,{
                            dialogue:scene.dialogue.map((item,j)=>j===dIdx?{...item,text:e.target.value}:item),
                          })}
                        />
                      </label>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>

      {confirmRegen&&(
        <div className="callout regen-warning" role="alert">
          <div>
            <b>Xác nhận tạo lại kịch bản</b>
            <p>Tạo lại sẽ gửi một yêu cầu mới tới Gemini API, bỏ qua bản nháp hiện tại và tiêu thụ thêm token.</p>
          </div>
          <div className="inline-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy||regenerating}
              onClick={()=>{setConfirmRegen(false);onRegenerate();}}
            >
              Xác nhận tạo lại
            </button>
            <button type="button" className="link-btn" onClick={()=>setConfirmRegen(false)}>Giữ bản hiện tại</button>
          </div>
        </div>
      )}

      <div className="preview-footer">
        <div className="preview-footer-copy">
          <strong>Bước B — Duyệt và sản xuất</strong>
          <small>Sau khi bấm duyệt, kịch bản đã chỉnh sửa được đưa thẳng vào hàng đợi và không gọi lại Gemini API.</small>
        </div>
        <div className="preview-footer-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy||regenerating}
            onClick={()=>setConfirmRegen(true)}
          >
            {regenerating?'Đang viết lại…':'Tạo lại kịch bản'}
          </button>
          <button
            type="button"
            className="primary approve-btn"
            disabled={busy||regenerating||!renderReady}
            onClick={onApprove}
          >
            DUYỆT KỊCH BẢN VÀ SẢN XUẤT PHIM
          </button>
        </div>
      </div>
    </section>
  );
}
