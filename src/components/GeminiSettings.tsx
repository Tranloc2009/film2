import React from 'react';
import type {GeminiHealthStatus} from '../story.ts';
import type {SessionUsage} from '../queue.ts';

export type GeminiHealthSnapshot={
  ready:boolean;
  configured:boolean;
  verified:boolean;
  status:GeminiHealthStatus;
  model:string;
  detail:string;
  checkedAt?:string;
  usage?:SessionUsage;
  recommendedModels?:readonly {id:string;label:string;tier:string}[];
};

const statusMeta:Record<GeminiHealthStatus,{label:string;tone:string}>={
  missing_key:{label:'Thiếu GEMINI_API_KEY',tone:'warn'},
  unverified:{label:'Đã có khóa · Chưa kiểm tra',tone:'neutral'},
  verified:{label:'Đã xác minh kết nối',tone:'verified'},
  rate_limited:{label:'Giới hạn tốc độ (429)',tone:'bad'},
  model_unavailable:{label:'Model không khả dụng',tone:'bad'},
  error:{label:'Lỗi kết nối API',tone:'bad'},
};

export type GeminiSettingsProps={
  ai:GeminiHealthSnapshot;
  model:string;
  busy:boolean;
  onChangeModel:(value:string)=>void;
  onSaveModel:()=>void;
  onTestConnection:()=>void;
};

export function GeminiSettings({
  ai,
  model,
  busy,
  onChangeModel,
  onSaveModel,
  onTestConnection,
}:GeminiSettingsProps){
  const badge=statusMeta[ai.status]??statusMeta.error;
  const presets=ai.recommendedModels??[
    {id:'gemini-4-hydrogen',label:'Gemini 4 Flash (Mặc định tiết kiệm)',tier:'flash'},
    {id:'gemini-3.1-flash-lite',label:'Gemini 3.1 Flash Lite (Siêu nhẹ)',tier:'lite'},
    {id:'gemini-4-neon',label:'Gemini 4 Pro (Kịch bản nâng cao)',tier:'pro'},
    {id:'gemini-2.5-flash',label:'Gemini 2.5 Flash (Ổn định)',tier:'flash'},
  ];

  return (
    <section className="panel settings gemini-settings">
      <div className="gemini-head">
        <div className="gemini-head-row">
          <h2>Gemini AI Biên kịch</h2>
          <span className={'status-pill '+badge.tone}>{badge.label}</span>
        </div>
        <p className="gemini-sub">Sử dụng Google Gemini Developer API chính thức trên máy chủ.</p>
      </div>

      <div className="gemini-status-list">
        <div className="system-row">
          <span><i className={ai.configured?'ready':'waiting'}/> Khóa API (GEMINI_API_KEY)</span>
          <small>{ai.configured?'Đã cấu hình trên máy chủ':'Chưa cấu hình'}</small>
        </div>
        <div className="system-row">
          <span><i className={ai.verified?'ready':'waiting'}/> Trạng thái xác minh</span>
          <small>{badge.label}</small>
        </div>
        <div className="system-row">
          <span><i className="ready"/> Model đang áp dụng</span>
          <small><code>{ai.model}</code></small>
        </div>
        <div className="system-row">
          <span><i className={ai.checkedAt?'ready':'waiting'}/> Lần kiểm tra gần nhất</span>
          <small>{ai.checkedAt?new Date(ai.checkedAt).toLocaleString('vi-VN'):'Chưa kiểm tra'}</small>
        </div>
      </div>

      <p className="gemini-detail">{ai.detail}</p>

      {ai.usage&&ai.usage.requests>0&&(
        <div className="usage-box">
          <strong>Thống kê sử dụng phiên hiện tại</strong>
          <div className="usage-metrics">
            <span>Yêu cầu API: <b>{ai.usage.requests}</b></span>
            {ai.usage.inputTokens!==undefined&&<span>Token vào: <b>{ai.usage.inputTokens.toLocaleString('vi-VN')}</b></span>}
            {ai.usage.outputTokens!==undefined&&<span>Token ra: <b>{ai.usage.outputTokens.toLocaleString('vi-VN')}</b></span>}
            {ai.usage.totalTokens!==undefined&&<span>Tổng token: <b>{ai.usage.totalTokens.toLocaleString('vi-VN')}</b></span>}
          </div>
        </div>
      )}

      <label className="field">
        <span>Model Gemini (để trống để dùng GEMINI_MODEL hoặc Flash mặc định)</span>
        <input
          value={model}
          onChange={e=>onChangeModel(e.target.value)}
          placeholder="Ví dụ: gemini-4-hydrogen"
          aria-label="Tên model Gemini"
        />
      </label>

      <div className="gemini-presets" aria-label="Gợi ý model Gemini">
        {presets.map(preset=>(
          <button
            type="button"
            key={preset.id}
            className={'preset-chip'+(model.trim()===preset.id||(!model.trim()&&ai.model===preset.id)?' selected':'')}
            onClick={()=>onChangeModel(preset.id)}
          >
            {preset.id}
          </button>
        ))}
      </div>

      <div className="review-actions">
        <button
          type="button"
          className="primary"
          disabled={busy||!ai.configured}
          onClick={onTestConnection}
        >
          Kiểm tra kết nối Gemini
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={onSaveModel}
        >
          Lưu model
        </button>
      </div>

      <details className="setup-guide" open={!ai.configured}>
        <summary>Hướng dẫn thiết lập GEMINI_API_KEY an toàn</summary>
        <div className="setup-guide-body">
          <div>
            <strong>Trên Google AI Studio:</strong>
            <p>Mở bảng <b>Settings → Secrets</b> của dự án và thêm biến môi trường <code>GEMINI_API_KEY</code> (tùy chọn <code>GEMINI_MODEL</code>). Khóa chỉ nằm trên máy chủ và không bao giờ hiển thị trên trình duyệt.</p>
          </div>
          <div>
            <strong>Trên Windows cục bộ:</strong>
            <p>Sao chép tệp <code>.env.example</code> thành <code>.env</code> ngay trong thư mục dự án, điền <code>GEMINI_API_KEY=...</code>, lưu lại rồi mở Studio bằng <code>Start-Studio.cmd</code>. Tệp <code>.env</code> đã được loại khỏi Git.</p>
          </div>
        </div>
      </details>
    </section>
  );
}
