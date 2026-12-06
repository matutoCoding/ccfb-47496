import { app } from '../../app/app';
import { h, card, btn, toast, clear } from '../widgets';
import { buildReportMarkdown, renderMarkdown, downloadText } from '../../core/report';
import { uid } from '../../core/data';
import type { ReportRecord } from '../../core/types';

export function mountReport(root: HTMLElement): () => void {
  clear(root);
  let markdown = '';
  let savedId: string | null = null;

  const previewHost = h('div', { class: 'report-preview markdown-body' });
  const reportMeta = h('div', { class: 'report-meta' });

  function build() {
    const session = app.session;
    markdown = buildReportMarkdown({
      material: app.material(),
      silo: app.siloDraft,
      aid: app.aid,
      sweep: app.sweep,
      aidTrials: app.aidTrials,
      live: session?.telemetry ?? null,
      events: session?.events ?? [],
    });
    previewHost.innerHTML = renderMarkdown(markdown);
    reportMeta.innerHTML = '';
    reportMeta.append(
      h('span', {}, `物料：${app.material().name}`),
      h('span', {}, `仓型：α=${app.siloDraft.alpha}° / D=${app.siloDraft.outletD}mm`),
      h('span', {}, app.sweep ? `含 ${app.sweep.length} 个锥角扫描结果` : '未含锥角扫描（建议先运行方案对比）'),
      h('span', {}, app.aidTrials ? `含 ${app.aidTrials.length} 组助流试验` : '未含助流试验（建议先运行助流效果对比）'),
    );
  }

  async function copyMd() {
    try {
      await navigator.clipboard.writeText(markdown);
      toast('报告 Markdown 已复制到剪贴板', 'success');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = markdown;
      document.body.append(ta);
      ta.select();
      try { document.execCommand('copy'); toast('报告已复制', 'success'); }
      catch { toast('复制失败，请手动选择文本', 'error'); }
      ta.remove();
    }
  }

  function downloadMd() {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadText(`料仓改造建议_${app.material().name}_${stamp}.md`, markdown);
    toast('Markdown 报告已下载', 'success');
  }

  function downloadJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      materials: app.materials,
      schemes: app.schemes,
      current: { materialId: app.materialId, silo: app.siloDraft, aid: app.aid, colorMode: app.colorMode, count: app.count },
      sweep: app.sweep,
      aidTrials: app.aidTrials,
      reports: app.reports,
    };
    downloadText(`料仓仿真数据_${Date.now()}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    toast('JSON 数据已导出', 'success');
  }

  async function saveReport() {
    const rec: ReportRecord = {
      id: savedId ?? uid('report'),
      title: `配料仓改造建议 · ${app.material().name} · α${app.siloDraft.alpha}°`,
      markdown,
      createdAt: Date.now(),
      context: { materialId: app.materialId, schemeId: app.siloDraft.alpha + '-' + app.siloDraft.outletD },
    };
    await app.saveReport(rec);
    savedId = rec.id;
    toast('报告已保存到 IndexedDB（报告库）', 'success');
    renderHistory();
  }

  function printReport() {
    window.print();
  }

  const actionCard = card('导出与归档',
    h('div', { class: 'report-actions' },
      btn('📄 下载 Markdown 报告', downloadMd, { variant: 'primary' }),
      btn('📋 复制全文', () => { void copyMd(); }),
      btn('💾 保存到 IndexedDB', () => { void saveReport(); }, { variant: 'success' }),
      btn('🖨 打印 / PDF', printReport),
      btn('🧾 导出全部数据 JSON', downloadJson),
      btn('🔄 用最新仿真数据重新生成', () => { build(); toast('报告已按最新遥测/试验重新生成', 'info'); }),
    ),
    reportMeta,
    h('div', { class: 'chart-note' }, '报告中的量化趋势来自本机 WebGPU-DEM 试验；若尚未运行「方案对比」与「助流装置试验」，报告将给出基于物性/壁面工程判据的建议，运行试验后重新生成即可填入实测对比表。'),
  );

  const historyHost = h('div', {});
  const historyCard = card(`已归档报告（${app.reports.length}）`, historyHost);

  const reportCard = card('改造建议报告（预览）', previewHost);

  root.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h2', { class: 'page-title' }, '导出改造建议'),
        h('p', { class: 'page-desc' }, '汇总物料物性、仓型诊断、锥角扫描趋势与助流 A/B 试验，自动生成可交付设备科的改造建议报告。')),
    ),
    actionCard,
    reportCard,
    historyCard,
  );

  function renderHistory() {
    clear(historyHost);
    if (!app.reports.length) {
      historyHost.append(h('div', { class: 'chart-placeholder' }, '暂无归档报告，点击「保存到 IndexedDB」归档当前报告。'));
      return;
    }
    const sorted = [...app.reports].sort((a, b) => b.createdAt - a.createdAt);
    historyHost.append(h('div', { class: 'report-history' }, ...sorted.map((r) =>
      h('div', { class: 'report-history-item' },
        h('div', { class: 'report-history-info' },
          h('strong', {}, r.title),
          h('small', {}, new Date(r.createdAt).toLocaleString('zh-CN')),
        ),
        h('div', { class: 'material-actions' },
          btn('查看', () => { markdown = r.markdown; savedId = r.id; previewHost.innerHTML = renderMarkdown(markdown); window.scrollTo({ top: 0, behavior: 'smooth' }); }),
          btn('下载', () => downloadText(`${r.title.replace(/[\\/:*?"<>|\s]+/g, '_')}.md`, r.markdown)),
          btn('删除', () => { void app.deleteReport(r.id).then(renderHistory); }, { variant: 'danger' }),
        ),
      ),
    )));
  }

  build();
  renderHistory();
  const unsub = app.subscribe(() => { /* 数据变化时历史列表由各自动作刷新 */ });
  return () => unsub();
}
