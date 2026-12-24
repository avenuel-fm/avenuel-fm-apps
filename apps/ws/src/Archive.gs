/* ───────────────────────── Supabase 이관 5단계: 주 1회 파일을 구글 드라이브로 (docs/설계/WS_Supabase이관.md 4.16) ─────────────────────────
   시트 메뉴 「⑫ Supabase: 주 1회 드라이브로 옮기기 켜기」로 예약 (매주 일요일 새벽 4시).
   파일 하나씩: Supabase 버킷에서 받기 → 드라이브(예전과 같은 폴더)에 저장 → 「링크가 있는 사람 보기」 → DB files 줄 고침 → 그다음에만 버킷 원본 지움.
   7일 지난 파일만 (그 주에 PDF를 다시 만들 때는 아직 Supabase 주소를 씀). 4분 반에 다 못 하면 1분 뒤 이어서.
   다 끝나면: 버킷에만 남은 파일 정리(2일 지난 것) → DB 백업(CSV, 드라이브 Supabase백업/날짜) → 실패가 있으면 스크립트 주인에게 메일.
   필요: 스크립트 속성 SUPABASE_URL · SUPABASE_SERVICE_KEY, Supabase 에서 supabase/10_archive.sql 실행 */

const ARC_ROOT = ['시설팀 통합업무', '20_업무지원'];
const ARC_DAYS = 7, ARC_ORPHAN_DAYS = 2, ARC_PAGE = 100, ARC_BUDGET = 270000;
const ARC_TABLES = ['files', 'settings', 'staff', 'change_log', 'signs', 'next_work', 'tbm', 'risk_list', 'daily_log', 'roster', 'roster_changes',
  'default_holidays', 'fire_ext', 'fire_checks', 'eh_stores', 'eh_devices', 'cs_sites', 'cs_items', 'cs_checks',
  'ahu_unit', 'ahu_temp', 'map_kv', 'map_floor', 'map_hist', 'map_restore', 'map_save',
  'cad_file', 'cad_cat', 'curtain_unit', 'climate_zone', 'climate_record', 'equip_usage', 'equip_hours',
  'fire_equip', 'fire_equip_checks', 'rw_photos', 'dw_day', 'dw_night', 'dw_rest', 'dw_defect', 'meter_reads'];   // 기기 표(ws_sessions)·PIN 잠금(ws_pin_guard)은 백업 안 함

function archiveMenu_() {
  migrateConf_();   // 열쇠가 없으면 여기서 안내
  ScriptApp.getProjectTriggers().forEach(function (tr) { if (tr.getHandlerFunction() === 'archiveFilesToDrive') ScriptApp.deleteTrigger(tr); });
  ScriptApp.newTrigger('archiveFilesToDrive').timeBased().everyWeeks(1).onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(4).inTimezone(TZ).create();
  const r = archiveFilesToDrive();
  SpreadsheetApp.getUi().alert('매주 일요일 새벽 4시에 Supabase 파일(7일 지난 것)을 드라이브로 옮기도록 켰습니다.\n\n지금 한 번 돌린 결과: ' + archiveSay_(r));
}
function archiveSay_(r) {
  return r.done ? '옮김 ' + r.n + '개, 버킷 정리 ' + r.orphans + '개, 백업 ' + r.backup + (r.fails.length ? '\n실패 ' + r.fails.length + '건 (메일 보냄)' : '')
    : '옮김 ' + r.n + '개 — 남은 것은 1분 뒤 이어서 합니다';
}

/** 주 1회 예약이 부름 (처음부터) */
function archiveFilesToDrive() { return archiveRun_(false); }
/** 시간이 모자라 1분 뒤 이어서 */
function archiveContinue_() {
  ScriptApp.getProjectTriggers().forEach(function (tr) { if (tr.getHandlerFunction() === 'archiveContinue_') ScriptApp.deleteTrigger(tr); });
  return archiveRun_(true);
}

function archiveRun_(cont, budgetMs) {
  migrateConf_();   // 열쇠가 없으면 아무것도 안 하고 멈춤
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { done: false, n: 0, fails: [], busy: true };
  try {
    const p = PropertiesService.getScriptProperties();
    if (!cont || !p.getProperty('ARC_CUTOFF')) {
      p.setProperties({ ARC_CUTOFF: new Date(Date.now() - ARC_DAYS * 86400000).toISOString(), ARC_CURSOR: '', ARC_FAILS: '[]', ARC_N: '0' });
    }
    const cutoff = p.getProperty('ARC_CUTOFF'), end = Date.now() + (budgetMs == null ? ARC_BUDGET : budgetMs);
    let cursor = p.getProperty('ARC_CURSOR') || '', n = Number(p.getProperty('ARC_N')) || 0, fails = JSON.parse(p.getProperty('ARC_FAILS') || '[]');
    const save = function () { p.setProperties({ ARC_CURSOR: cursor, ARC_N: String(n), ARC_FAILS: JSON.stringify(fails.slice(-200)) }); };
    let more = true;
    // 번호(id) 순서로 커서를 넘김 → 실패한 파일에 막혀 같은 자리를 돌지 않음 (실패는 다음 주에 다시)
    page: while (Date.now() < end) {
      const rows = JSON.parse(sbReq_('get', '/rest/v1/files?select=id,kind,storage_path,file_name,drive_folder&is_archived=eq.false&storage_path=not.is.null' +
        '&created_at=lt.' + encodeURIComponent(cutoff) + (cursor ? '&id=gt.' + cursor : '') + '&order=id&limit=' + ARC_PAGE).getContentText());
      if (!rows.length) { more = false; break; }
      for (let i = 0; i < rows.length; i++) {
        if (p.getProperty('ARCQ_STOP') === '1') {
          p.deleteProperty('ARCQ_ACTIVE'); p.deleteProperty('ARCQ_STOP');
          archiveProgress_(false, jobId, totalCnt, proc, del, curDate, beforeBytes, bytesNow, '');
          return { ok: true, stopped: true, n: n, deleted: del };
        }
        if (Date.now() >= end) break page;
        try { archiveOne_(rows[i]); n++; } catch (e) { fails.push((rows[i].file_name || rows[i].storage_path) + ': ' + e.message); }
        cursor = rows[i].id;
        save();
      }
    }
    save();
    if (more) {
      ScriptApp.newTrigger('archiveContinue_').timeBased().after(60000).create();
      return { done: false, n: n, fails: fails };
    }
    let orphans = 0, backup = '';
    try { const orp = archiveOrphans_(); orphans = orp.deleted; if (orp.fails.length) fails = fails.concat(orp.fails); } catch (e) { fails.push('버킷 정리: ' + e.message); }
    try { backup = archiveBackup_(); } catch (e) { fails.push('DB 백업: ' + e.message); }
    p.deleteProperty('ARC_CUTOFF');
    log_('예약 작업', 'Supabase 파일 드라이브로', '', '옮김 ' + n + ', 버킷 정리 ' + orphans + ', 백업 ' + backup + ', 실패 ' + fails.length);
    if (fails.length) {
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[업무지원] Supabase 파일 드라이브 옮기기 실패 ' + fails.length + '건',
        '옮긴 파일 ' + n + '개, 실패 ' + fails.length + '건. 실패한 파일은 Supabase에 그대로 있고 다음 주에 다시 해 봅니다.\n\n' + fails.join('\n'));
    }
    return { done: true, n: n, fails: fails, orphans: orphans, backup: backup };
  } finally {
    lock.releaseLock();
  }
}

/** Supabase Storage 단건 공식 삭제 (Google Apps Script DELETE 는 body 없이 URL 경로로 호출해야 정상 동작) */
function archiveDelObj_(storagePath) {
  const segs = String(storagePath || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  if (!segs) return false;
  sbReq_('delete', '/storage/v1/object/ws-files/' + segs);
  return true;
}

/** 파일 하나: 드라이브 저장 → 공유 → DB 고침 → 원본 지움 (DB 고치기 전에 멈추면 원본은 그대로) */
function archiveOne_(f) {
  const folder = folderPath_(ARC_ROOT.concat(String(f.drive_folder || '기타').split('/').filter(String)));
  const name = f.file_name || String(f.storage_path).split('/').pop(), tag = 'ws-file:' + f.id;
  let id = '';
  // 지난번에 드라이브 저장까지만 하고 멈췄으면 그 파일을 씀 (두 번 저장 안 함)
  for (const it = folder.getFilesByName(name); !id && it.hasNext();) { const x = it.next(); if (x.getDescription() === tag) id = x.getId(); }
  if (!id) id = saveBlob_(folder, sbReq_('get', '/storage/v1/object/ws-files/' + f.storage_path).getBlob(), name, tag);
  DriveApp.getFileById(id).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const up = JSON.parse(sbReq_('patch', '/rest/v1/files?id=eq.' + f.id + '&is_archived=eq.false',
    { file_url: driveFileUrl_(f.kind, id), drive_id: id, is_archived: true, storage_path: null }, { Prefer: 'return=representation' }).getContentText());
  if (up.length !== 1) throw new Error('DB 줄을 고치지 못함');
  try { return archiveDelObj_(f.storage_path); } catch (e) { return false; /* 남은 원본은 아래 버킷 정리가 지움 */ }
}

const ARC_BATCH = 12;
let _arcFolderCache = {}, _arcRootShared = false;

function archiveRootShareOnce_() {
  if (_arcRootShared) return;
  _arcRootShared = true;
  try {
    folderPath_(ARC_ROOT).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {}
}

function archiveFolderCached_(driveFolder) {
  const key = String(driveFolder || '기타').split('/').filter(String).join('/');
  if (_arcFolderCache[key]) return _arcFolderCache[key];
  const f = folderPath_(ARC_ROOT.concat(key ? key.split('/') : ['기타']));
  _arcFolderCache[key] = f;
  return f;
}

/** Supabase Storage 12건 병렬 단건 삭제 (body 없는 공식 DELETE API + UrlFetchApp.fetchAll) */
function archiveDelBatch_(paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return { deleted: 0, fails: [] };
  const c = migrateConf_();
  const reqs = list.map(function (p) {
    const segs = String(p).split('/').filter(Boolean).map(encodeURIComponent).join('/');
    return {
      url: c.url + '/storage/v1/object/ws-files/' + segs,
      method: 'delete',
      muteHttpExceptions: true,
      headers: { apikey: c.key, Authorization: 'Bearer ' + c.key }
    };
  });
  const resps = typeof UrlFetchApp.fetchAll === 'function'
    ? UrlFetchApp.fetchAll(reqs)
    : reqs.map(function (r) { return UrlFetchApp.fetch(r.url, r); });
  let deleted = 0;
  const fails = [];
  for (let i = 0; i < resps.length; i++) {
    const code = resps[i].getResponseCode();
    if ((code >= 200 && code < 300) || code === 404) deleted++;
    else fails.push(list[i] + ': 삭제 실패 (' + code + ')');
  }
  return { deleted: deleted, fails: fails };
}

/** 12건 병렬 배치 백업: 동시 다운로드 → 캐시된 폴더 저장(상속 공유) → 1회 DB 일괄 갱신 → 동시 삭제 */
function archiveBatch_(rows) {
  if (!rows || !rows.length) return { backed: 0, deleted: 0, fails: [], skips: [] };
  archiveRootShareOnce_();
  const c = migrateConf_();
  const getReqs = rows.map(function (r) {
    const segs = String(r.storage_path || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
    return {
      url: c.url + '/storage/v1/object/ws-files/' + segs,
      method: 'get',
      muteHttpExceptions: true,
      headers: { apikey: c.key, Authorization: 'Bearer ' + c.key }
    };
  });
  const resps = typeof UrlFetchApp.fetchAll === 'function'
    ? UrlFetchApp.fetchAll(getReqs)
    : getReqs.map(function (r) { return UrlFetchApp.fetch(r.url, r); });

  const dbItems = [], delPaths = [], fails = [], skips = [];
  let backed = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], res = resps[i], code = res.getResponseCode();
    if (code === 404 || (code === 400 && /NoSuchKey|Object not found|"statusCode":"404"/i.test(String(res.getContentText())))) {
      dbItems.push({ id: String(row.id), missing: true });
      continue;
    }
    if (code < 200 || code >= 300) {
      fails.push((row.file_name || row.storage_path) + ': 다운로드 실패 (' + code + ')');
      skips.push(row.id);
      continue;
    }
    try {
      const folder = archiveFolderCached_(row.drive_folder);
      const name = row.file_name || String(row.storage_path).split('/').pop();
      const tag = 'ws-file:' + row.id;
      const id = saveBlob_(folder, res.getBlob(), name, tag);
      dbItems.push({ id: String(row.id), file_url: driveFileUrl_(row.kind, id), drive_id: id, missing: false });
      delPaths.push(row.storage_path);
      backed++;
    } catch (e) {
      fails.push((row.file_name || row.storage_path) + ': ' + (e && e.message ? e.message : e));
      skips.push(row.id);
    }
  }

  if (dbItems.length) {
    sbReq_('post', '/rest/v1/rpc/ws_archive_batch_done', { p_items: dbItems });
  }
  const delRes = archiveDelBatch_(delPaths);
  if (delRes.fails.length) fails.push.apply(fails, delRes.fails);
  return { backed: backed, deleted: delRes.deleted, fails: fails, skips: skips };
}

/** 버킷에만 있고 DB(files.storage_path)가 가리키지 않는 파일 지움: 이미 백업된 잔여분·원본 지우기 실패분. 막 올린 것은 남김(2일) */
function archiveOrphans_(endTime, targetBytes, curBytes) {
  const live = {};
  for (let off = 0; ; off += 1000) {
    const rows = JSON.parse(sbReq_('get', '/rest/v1/files?select=storage_path&storage_path=not.is.null&order=id&limit=1000&offset=' + off).getContentText());
    rows.forEach(function (r) { live[r.storage_path] = 1; });
    if (rows.length < 1000) break;
  }
  const old = targetBytes ? Date.now() : (Date.now() - ARC_ORPHAN_DAYS * 86400000), dead = [];
  const walk = function (prefix) {
    for (let off = 0; ; off += 1000) {
      const items = JSON.parse(sbReq_('post', '/storage/v1/object/list/ws-files', { prefix: prefix, limit: 1000, offset: off, sortBy: { column: 'name', order: 'asc' } }).getContentText());
      items.forEach(function (it) {
        const path = prefix + it.name;
        if (it.id === null) walk(path + '/');   // 폴더
        else if (!live[path] && (targetBytes || new Date(it.created_at).getTime() < old)) {
          dead.push({ p: path, t: new Date(it.created_at).getTime() || 0, sz: Number(it.metadata && it.metadata.size) || 0 });
        }
      });
      if (items.length < 1000) break;
    }
  };
  walk('');
  dead.sort(function (a, b) { return a.t - b.t; });   // 오래된 날짜순 삭제
  let deleted = 0, more = false, rem = Number(curBytes) || 0;
  const fails = [];
  for (let i = 0; i < dead.length; i += ARC_BATCH) {
    if (targetBytes && rem <= targetBytes) break;
    if (endTime && Date.now() >= endTime) { more = true; break; }
    const chunk = dead.slice(i, i + ARC_BATCH);
    const dr = archiveDelBatch_(chunk.map(function (x) { return x.p; }));
    deleted += dr.deleted;
    if (dr.fails.length) fails.push.apply(fails, dr.fails);
    if (rem > 0) chunk.forEach(function (x) { rem = Math.max(0, rem - x.sz); });
  }
  return { deleted: deleted, more: more, fails: fails, bytesNow: rem };
}

/** DB 표마다 CSV 하나 → 드라이브 Supabase백업/YYYY-MM-DD (엑셀에서 한글이 보이게 BOM) */
function archiveBackup_() {
  const day = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const folder = folderPath_(ARC_ROOT.concat(['Supabase백업', day]));
  const cell = function (v) {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  ARC_TABLES.forEach(function (t) {
    const rows = JSON.parse(sbReq_('post', '/rest/v1/rpc/ws_backup', { p_table: t }).getContentText());
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const csv = [cols.map(cell).join(',')].concat(rows.map(function (r) { return cols.map(function (c) { return cell(r[c]); }).join(','); })).join('\r\n');
    saveBlob_(folder, Utilities.newBlob('﻿' + csv, 'text/csv'), t + '.csv', 'Supabase 백업 ' + day);
  });
  return day + ' 표 ' + ARC_TABLES.length + '개';
}

/* ───────────────────────── 전체 Storage 80% 초과 시 자동 드라이브 백업 → 최근 300MB만 남기고 삭제 ─────────────────────────
   오래된 날짜순 백업 → Supabase 단건 삭제(300MB 이하까지) → 소장 진행률/예상남은시간 & 완료(작업내용·경과시간) 팝업 */
const ARC_QUOTA_BYTES = 858993459;   // 80% of 1 GB
const ARC_TARGET_BYTES = 314572800;  // 300 MB
const ARC_DRIVE_PATH = '내 드라이브 › 시설팀 통합업무 › 20_업무지원';

function archiveQuotaMenu_() {
  migrateConf_();
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    const fn = tr.getHandlerFunction();
    if (fn === 'archiveQuotaCheck_' || fn === 'archiveFilesToDrive' || fn === 'archiveContinue_') ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger('archiveQuotaCheck_').timeBased().everyMinutes(15).create();
  const r = archiveQuotaCheck_();
  SpreadsheetApp.getUi().alert('15분마다 Supabase 전체 Storage(80%)를 확인해 초과 시 최근 300MB만 남기고 오래된 순으로 드라이브 백업·삭제하도록 켰습니다. (기존 주기 백업 예약은 제거됨)\n\n지금 확인 결과: ' + JSON.stringify(r));
}

function archiveQuotaCheck_() {
  migrateConf_();
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    const fn = tr.getHandlerFunction();
    if (fn === 'archiveFilesToDrive' || fn === 'archiveContinue_') ScriptApp.deleteTrigger(tr);
  });
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('ARCQ_ACTIVE') === '1') return archiveQuotaRun_(true);
  const st = JSON.parse(sbReq_('post', '/rest/v1/rpc/ws_storage_quota_status', {}).getContentText());
  if (!st || !st.over) return { ok: true, over: false, bytes: (st && st.bytes) || 0 };
  return archiveQuotaRun_(false);
}

function archiveQuotaContinue_() {
  ScriptApp.getProjectTriggers().forEach(function (tr) { if (tr.getHandlerFunction() === 'archiveQuotaContinue_') ScriptApp.deleteTrigger(tr); });
  return archiveQuotaRun_(true);
}

function archiveProgress_(running, jobId, totalCount, doneCount, deletedCount, currentDate, bytesBefore, bytesNow, lastError) {
  try {
    sbReq_('post', '/rest/v1/rpc/ws_archive_progress_set', {
      p_running: !!running,
      p_job_id: String(jobId || ''),
      p_total_count: Number(totalCount) || 0,
      p_done_count: Number(doneCount) || 0,
      p_deleted_count: Number(deletedCount) || 0,
      p_current_date: String(currentDate || ''),
      p_bytes_before: Number(bytesBefore) || 0,
      p_bytes_now: Number(bytesNow) || 0,
      p_last_error: String(lastError || ''),
      p_drive_path: ARC_DRIVE_PATH
    });
  } catch (e) {}
}

function archiveNotice_(jobId, phase, beforeBytes, afterBytes, moved, detail, elapsedSec) {
  try {
    sbReq_('post', '/rest/v1/rpc/ws_archive_notice_add', {
      p_job_id: String(jobId || ''),
      p_phase: String(phase || 'started'),
      p_bytes_before: Number(beforeBytes) || 0,
      p_bytes_after: Number(afterBytes) || 0,
      p_moved_count: Number(moved) || 0,
      p_detail: String(detail || ''),
      p_elapsed_sec: Number(elapsedSec) || 0
    });
  } catch (e) { /* 알림 기록 실패해도 백업은 계속 */ }
}

function archiveStop_(token) {
  migrateConf_();
  let v;
  try {
    v = JSON.parse(sbReq_('post', '/rest/v1/rpc/ws_boss_verify', { p_token: String(token || '') }).getContentText());
  } catch (e) {
    return { ok: false, error: '소장 권한 확인 실패: ' + (e && e.message ? e.message : e) };
  }
  if (!v || !v.ok) return { ok: false, error: '소장만 백업을 중단할 수 있습니다.' };
  const p = PropertiesService.getScriptProperties();
  p.setProperty('ARCQ_STOP', '1');
  p.deleteProperty('ARCQ_ACTIVE');
  ScriptApp.getProjectTriggers().forEach(function (tr) { if (tr.getHandlerFunction() === 'archiveQuotaContinue_') ScriptApp.deleteTrigger(tr); });
  archiveProgress_(false, p.getProperty('ARCQ_JOB') || '', Number(p.getProperty('ARCQ_TOTAL')) || 0, Number(p.getProperty('ARCQ_PROC')) || 0, Number(p.getProperty('ARCQ_DEL')) || 0, p.getProperty('ARCQ_CUR_DATE') || '', Number(p.getProperty('ARCQ_BEFORE')) || 0, 0, '');
  log_('소장 백업 중단', '즉시 백업 중단 요청', p.getProperty('ARCQ_JOB') || '', '');
  return { ok: true, stopped: true };
}

function archiveManualStart_(token) {
  migrateConf_();
  let v;
  try {
    v = JSON.parse(sbReq_('post', '/rest/v1/rpc/ws_boss_verify', { p_token: String(token || '') }).getContentText());
  } catch (e) {
    return { ok: false, error: '소장 권한 확인 실패: ' + (e && e.message ? e.message : e) };
  }
  if (!v || !v.ok) return { ok: false, error: '소장만 즉시 백업을 실행할 수 있습니다.' };
  return archiveQuotaRun_(false, null, true);
}

function archiveQuotaRun_(cont, budgetMs, forceManual) {
  migrateConf_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: true, busy: true };
  try {
    const p = PropertiesService.getScriptProperties();
    if (!cont || p.getProperty('ARCQ_ACTIVE') !== '1') {
      const st0 = JSON.parse(sbReq_('post', '/rest/v1/rpc/ws_storage_quota_status', {}).getContentText());
      if (!forceManual && (!st0 || !st0.over)) return { ok: true, over: false, bytes: (st0 && st0.bytes) || 0 };
      let totalCnt = 0;
      try {
        const cntRes = sbReq_('get', '/rest/v1/files?select=id&is_archived=eq.false&storage_path=not.is.null', undefined, { Prefer: 'count=exact', Range: '0-0' });
        const cr = String((cntRes.getHeaders && (cntRes.getHeaders()['Content-Range'] || cntRes.getHeaders()['content-range'])) || '');
        const m = /\/(\d+)$/.exec(cr);
        if (m) totalCnt = Number(m[1]) || 0;
      } catch (e) {}
      const jobId = (forceManual ? 'M-' : 'Q-') + Utilities.formatDate(new Date(), TZ, 'yyyyMMddHHmmss');
      p.deleteProperty('ARCQ_STOP');
      p.setProperties({
        ARCQ_ACTIVE: '1',
        ARCQ_JOB: jobId,
        ARCQ_BEFORE: String((st0 && st0.bytes) || 0),
        ARCQ_TOTAL: String(totalCnt),
        ARCQ_CUR_DATE: '',
        ARCQ_SKIP: '[]',
        ARCQ_N: '0',
        ARCQ_PROC: '0',
        ARCQ_DEL: '0',
        ARCQ_FAILS: '[]',
        ARCQ_MANUAL: forceManual ? '1' : '0',
        ARCQ_START_MS: String(Date.now())
      });
      archiveProgress_(true, jobId, totalCnt, 0, 0, '', (st0 && st0.bytes) || 0, (st0 && st0.bytes) || 0, '');
      archiveNotice_(jobId, 'started', (st0 && st0.bytes) || 0, 0, 0, (forceManual ? '소장 즉시 백업' : '80% 초과 자동 백업') + ' · 폴더: ' + ARC_DRIVE_PATH, 0);
    }
    const jobId = p.getProperty('ARCQ_JOB') || 'Q-0';
    const beforeBytes = Number(p.getProperty('ARCQ_BEFORE')) || 0;
    let totalCnt = Number(p.getProperty('ARCQ_TOTAL')) || 0;
    let curDate = p.getProperty('ARCQ_CUR_DATE') || '';
    const isManual = p.getProperty('ARCQ_MANUAL') === '1';
    const end = Date.now() + (budgetMs == null ? ARC_BUDGET : budgetMs);
    let skip = JSON.parse(p.getProperty('ARCQ_SKIP') || '[]'), n = Number(p.getProperty('ARCQ_N')) || 0, proc = Number(p.getProperty('ARCQ_PROC')) || n, del = Number(p.getProperty('ARCQ_DEL')) || 0, fails = JSON.parse(p.getProperty('ARCQ_FAILS') || '[]');
    let bytesNow = beforeBytes;
    const save = function () {
      p.setProperties({ ARCQ_CUR_DATE: curDate, ARCQ_SKIP: JSON.stringify(skip.slice(-200)), ARCQ_N: String(n), ARCQ_PROC: String(proc), ARCQ_DEL: String(del), ARCQ_FAILS: JSON.stringify(fails.slice(-200)) });
    };
    let more = true, targetReached = false;
    page: while (Date.now() < end) {
      const skipQ = skip.length ? '&id=not.in.(' + skip.join(',') + ')' : '';
      const rows = JSON.parse(sbReq_('get', '/rest/v1/files?select=id,kind,storage_path,file_name,drive_folder,created_at&is_archived=eq.false&storage_path=not.is.null' +
        skipQ + '&order=created_at.asc,id.asc&limit=' + ARC_PAGE).getContentText());
      if (!rows.length) { more = false; break; }
      if (totalCnt < proc + rows.length) totalCnt = proc + rows.length;
      for (let i = 0; i < rows.length; i += ARC_BATCH) {
        if (p.getProperty('ARCQ_STOP') === '1') {
          p.deleteProperty('ARCQ_ACTIVE'); p.deleteProperty('ARCQ_STOP');
          archiveProgress_(false, jobId, totalCnt, proc, del, curDate, beforeBytes, bytesNow, '');
          return { ok: true, stopped: true, n: n, deleted: del };
        }
        if (Date.now() >= end) break page;
        const chunk = rows.slice(i, i + ARC_BATCH);
        curDate = String(chunk[chunk.length - 1].created_at || '').slice(0, 10);
        proc += chunk.length;
        try {
          const br = archiveBatch_(chunk);
          n += br.backed;
          del += br.deleted;
          if (br.fails.length) fails.push.apply(fails, br.fails);
          if (br.skips.length) skip.push.apply(skip, br.skips);
        } catch (e) {
          fails.push('배치 처리 오류: ' + (e && e.message ? e.message : e));
          chunk.forEach(function (r) { skip.push(r.id); });
        }
        save();
        try {
          const stNow = JSON.parse(sbReq_('post', '/rest/v1/rpc/ws_storage_quota_status', {}).getContentText());
          if (stNow && typeof stNow.bytes === 'number') bytesNow = stNow.bytes;
        } catch (e) {}
        archiveProgress_(true, jobId, totalCnt, proc, del, curDate, beforeBytes, bytesNow, fails.length ? fails[fails.length - 1] : '');
        if (bytesNow <= ARC_TARGET_BYTES) { targetReached = true; more = false; break page; }
      }
    }
    save();
    if (p.getProperty('ARCQ_STOP') === '1') {
      p.deleteProperty('ARCQ_ACTIVE'); p.deleteProperty('ARCQ_STOP');
      archiveProgress_(false, jobId, totalCnt, proc, del, curDate, beforeBytes, bytesNow, '');
      return { ok: true, stopped: true, n: n, deleted: del };
    }
    if (more && !targetReached) {
      ScriptApp.newTrigger('archiveQuotaContinue_').timeBased().after(60000).create();
      return { ok: true, done: false, n: n, deleted: del, bytesNow: bytesNow };
    }
    let orphans = 0, moreOrphans = false;
    if (bytesNow > ARC_TARGET_BYTES) {
      try {
        const orp = archiveOrphans_(end, ARC_TARGET_BYTES, bytesNow);
        orphans = orp.deleted;
        del += orphans;
        moreOrphans = orp.more;
        bytesNow = orp.bytesNow;
        if (orp.fails.length) fails = fails.concat(orp.fails);
      } catch (e) { fails.push('버킷 정리: ' + e.message); }
      save();
      archiveProgress_(moreOrphans, jobId, totalCnt, n, del, curDate, beforeBytes, bytesNow, fails.length ? fails[fails.length - 1] : '');
    }
    if (moreOrphans) {
      ScriptApp.newTrigger('archiveQuotaContinue_').timeBased().after(60000).create();
      return { ok: true, done: false, n: n, deleted: del, bytesNow: bytesNow };
    }
    let afterBytes = bytesNow;
    try {
      const st1 = JSON.parse(sbReq_('post', '/rest/v1/rpc/ws_storage_quota_status', {}).getContentText());
      afterBytes = (st1 && st1.bytes) || 0;
    } catch (e) {}
    const startMs = Number(p.getProperty('ARCQ_START_MS')) || Date.now();
    const elapsedSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
    p.deleteProperty('ARCQ_ACTIVE');
    archiveProgress_(false, jobId, totalCnt, n, del, curDate, beforeBytes, afterBytes, fails.length ? fails[fails.length - 1] : '');
    log_(isManual ? '소장 즉시 백업' : '자동 백업', '오래된 순 드라이브 백업', jobId, '옮김 ' + n + ', Supabase 삭제 ' + del + ', 남은 ' + afterBytes + 'B, 경과 ' + elapsedSec + '초, 실패 ' + fails.length);
    const det = 'Supabase 삭제 ' + del + '건 · 폴더: ' + ARC_DRIVE_PATH + (fails.length ? ' · 실패 ' + fails.length + '건' : '');
    archiveNotice_(jobId, 'completed', beforeBytes, afterBytes, n, det, elapsedSec);
    return { ok: true, done: true, n: n, deleted: del, orphans: orphans, afterBytes: afterBytes, fails: fails };
  } finally {
    lock.releaseLock();
  }
}
