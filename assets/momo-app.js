    const { createApp, markRaw } = Vue;
    const APP_VERSION = '2026.12.31-home-1';
    // Match Tailwind's lg breakpoint for the mutually exclusive list layouts.
    const desktopListMedia = window.matchMedia('(min-width: 1024px)');
    const LEGACY_LOCAL_SNAPSHOTS_KEY = 'momo_backup_snapshots';
    const CLOUD_REVIEW_PREFIX = 'momo_cloud_review_';
    const PRIMARY_LOCAL_KEYS = new Set(['momo_orders','momo_expenses','momo_inventory','momo_customers','momo_prepaidLedger',
      'momo_crmNotes','momo_crmFormulas','momo_closeoutRecords','momo_servicesConfig','momo_operation_logs']);
    const LEGACY_PRE_CLOUD_PREFIX = 'momo_precloud_backup_';
    const LOCAL_SNAPSHOT_STORES = ['metadata', 'payloads'];
    const CLOUD_BACKUP_RETRY_DELAYS = [15000, 60000, 300000, 900000];
    const AUTOMATIC_BACKUP_KIND = 'automatic-daily-v1';
    const AUTO_BACKUP_SETTING = 'momo_automatic_cloud_backup';
    const CLOUD_MARKER_FULL_CHECK_MS = 15 * 60 * 1000;
    const CLOUD_MARKER_FALLBACK_MS = 5 * 60 * 1000;
    const CLOUD_STARTUP_PROOF_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
    let localSnapshotQueue = Promise.resolve();
    const LOCAL_DIAGNOSTIC_KEYS = { calendar: 'momo_sync_report', runtime: 'momo_runtime_diagnostics' };
    const localDiagnosticQueues = { calendar: Promise.resolve(), runtime: Promise.resolve() };
    const RUNTIME_DIAGNOSTIC_LIMIT = 50;
    const RUNTIME_DIAGNOSTIC_BYTE_LIMIT = 48 * 1024;
    const ORDERS_PAGE_DAY_BATCH = 14;
    const CALENDAR_WRITE_KEYS = ['momo_orders', 'momo_customers', 'momo_prepaidLedger', 'momo_data_schema_version', 'momo_cloud_pending_write'];
    const ORDER_WRITE_KEYS = [...CALENDAR_WRITE_KEYS, 'momo_operation_logs'];
    const ROW_DELETE_QUEUE_KEY = 'momo_pending_expense_deletes'; // Keep existing queued expenses readable across updates.
    const EXPENSE_DELETE_WRITE_KEYS = ['momo_expenses', ROW_DELETE_QUEUE_KEY];
    const INVENTORY_DELETE_WRITE_KEYS = ['momo_inventory', ROW_DELETE_QUEUE_KEY];
    const CLOSEOUT_UNLOCK_WRITE_KEYS = ['momo_closeoutRecords', 'momo_pending_closeout_unlocks', 'momo_cloud_pending_write'];
    const MANUAL_ORDER_CANCELLATION_SOURCE = 'manual_cancelled';
    if (!window.MomoCore) throw new Error('MomoCore not loaded');
    const MomoCore = window.MomoCore;

    // 空白初始資料；正式資料由行事曆同步或手動建立
    const defaultOrders = [];
    const defaultExpenses = [];
    const defaultInventory = [];
    const defaultCrmNotes = {};

    // 每日一則台式幽默 / 冷知識 / 髮型師語錄 (共 31 則，按日期輪播)
    const dailyGreetings = [
      { title: '今天也是美麗的一天，MOMO', sub: '冷知識：人的頭髮平均每個月長 1.25 公分，一年大約 15 公分喔！' },
      { title: 'MOMO 早安，今天也穩穩營業', sub: '冷笑話：為什麼髮型師都很冷靜？因為他們很會「剪」持。' },
      { title: '歡迎回來營運總部，辛苦的 MOMO', sub: '冷知識：亞洲人的頭髮直徑是歐洲人的兩倍粗。' },
      { title: '嗨 MOMO，今天也把客人整理好', sub: '台式幽默：客人說「隨便剪」，是設計師最大的恐怖片。' },
      { title: '又是忙碌的一天，加油 MOMO', sub: '冷知識：一根頭髮可以承受 100 克的重量，整頭頭髮可以撐住兩頭大象！' },
      { title: 'MOMO 你今天的氣場很穩', sub: '台式幽默：設計師的名言——「你上次是誰剪的？」（無聲的控訴）' },
      { title: '今天的 MOMO 也狀態很好', sub: '冷知識：頭髮是人體上生長第二快的組織，僅次於骨髓。' },
      { title: '來吧 MOMO，今天繼續創造好作品', sub: '冷笑話：頭髮為什麼不會迷路？因為它有「髮」線導航。' },
      { title: '哈囉 MOMO，今天也照節奏走', sub: '冷知識：金髮的人平均有 14 萬根頭髮，黑髮約 10 萬根。' },
      { title: '今天天氣適合好好營業，MOMO', sub: '台式幽默：「我只是想修一下瀏海」——最後變全新造型的開場白。' },
      { title: 'MOMO 駕到，誰與爭鋒！', sub: '冷知識：每天掉 50~100 根頭髮是正常的，不用太擔心啦！' },
      { title: '今天也要用剪刀征服全場，MOMO', sub: '冷笑話：為什麼染髮要很久？因為顏色需要「深入髮」展。' },
      { title: '美好的一天從打開營運總部開始', sub: '冷知識：頭髮在水中可以伸展到原長度的 130%！' },
      { title: 'MOMO～今天也是被需要的一天呢', sub: '台式幽默：客人坐下第一句「我不知道要剪什麼」，設計師內心：我也不知道啊。' },
      { title: '準備好了嗎？今天要爆單囉 MOMO！', sub: '冷知識：世界上最長的頭髮紀錄超過 5 公尺，來自中國！' },
      { title: '每一剪都是藝術，MOMO 你是藝術家', sub: '冷笑話：頭髮說什麼讓吹風機感動？「你讓我飄飄然。」' },
      { title: 'MOMO 今天心情怎麼樣？希望是開心的！', sub: '冷知識：頭髮的主要成分是角蛋白，跟你的指甲成分一樣喔！' },
      { title: '今天的業績就交給穩定的 MOMO', sub: '台式幽默：「我要跟上次一樣就好」——但上次是另一位設計師剪的。' },
      { title: '陽光、微笑、好手藝——MOMO 三大法寶', sub: '冷知識：紅髮是最稀有的天然髮色，全球只有 1 到 2% 的人擁有。' },
      { title: '嘿 MOMO！今天也要讓鏡子裡的客人驚豔', sub: '冷笑話：為什麼設計師從不遲到？因為他們總是很「剪」時。' },
      { title: 'MOMO 的技術就是最好的行銷！', sub: '冷知識：健康的頭髮在乾燥狀態下，彈性可以伸展 20% 不斷裂。' },
      { title: '今天也是讓人變漂亮的好日子', sub: '台式幽默：「幫我剪短一點就好」——短多少算短呢？一公分？十公分？' },
      { title: 'MOMO～你的雙手就是魔法棒', sub: '冷知識：頭髮可以測出你過去幾個月攝取的物質，就像身體的日記本！' },
      { title: '開工啦 MOMO，今天也把節奏顧好', sub: '冷笑話：為什麼護髮素很黏人？因為它離不開你的「髮」絲。' },
      { title: '每位客人離開時的笑容，都是 MOMO 的成績', sub: '冷知識：黑色是全球最常見的髮色，約 75 到 85% 的人是黑髮。' },
      { title: 'MOMO 加油！月底薪水靠今天的你了', sub: '台式幽默：設計師最怕聽到的話——「我朋友說這個顏色很好看」。' },
      { title: '今天的 MOMO 也太好看了吧', sub: '冷知識：一個人的頭髮全部接起來的長度，一輩子可以繞地球好幾圈！' },
      { title: '技術好 + 態度讚 = MOMO 本人！', sub: '冷笑話：「你的頭髮會說話嗎？」「會啊，它每天都在跟我『髮』牢騷。」' },
      { title: '客人開心、MOMO 開心、口袋也開心！', sub: '冷知識：古埃及人用蜂蜜和蓖麻油做護髮，已經有 5000 年歷史了！' },
      { title: 'MOMO 你知道嗎？你笑起來超好看的', sub: '台式幽默：每個設計師心中都有一句話：「你確定要染這個顏色？」' },
      { title: '今天也要元氣滿滿喔，MOMO！', sub: '冷知識：頭髮的生長週期分三階段，一根頭髮可以生長 2~7 年才掉落！' }
    ];

    // 系統預設美髮服務對照字典
    const defaultServicesConfig = [
      { name: '頭皮健康髮浴', duration: 60, price: 600 },
      { name: '[紓壓調理]頭皮健康髮浴', duration: 60, price: 600 },
      { name: '頭皮初淨調理', duration: 120, price: 2000 },
      { name: '孩童剪髮', duration: 30, price: 400 },
      { name: '[精緻剪髮]孩童剪髮', duration: 30, price: 400 },
      { name: '孩童洗+剪', duration: 60, price: 550 },
      { name: '剪髮', duration: 30, price: 600 },
      { name: '洗+剪', duration: 60, price: 800 },
      { name: '健康髮浴+剪', duration: 90, price: 1100 },
      { name: '頭皮初淨調理+剪髮', duration: 150, price: 2200 },
      { name: '頭皮初淨調理+剪髮「優惠活動」', duration: 150, price: 2200 },
      { name: '特殊染', duration: 600, price: 4000 },
      { name: '特殊色、漂髮、挑染、設計染', duration: 600, price: 4000 },
      { name: '男生短髮', duration: 60, price: 1400 },
      { name: '[單色染髮]男生短髮', duration: 60, price: 1400 },
      { name: '短髮染髮', duration: 120, price: 2200 },
      { name: '中長染髮', duration: 150, price: 2500 },
      { name: '長髮染髮', duration: 150, price: 2800 },
      { name: '特長染髮', duration: 150, price: 3100 },
      { name: '特殊色', duration: 600, price: 5000 },
      { name: '[特殊色]特殊色', duration: 600, price: 5000 },
      { name: '髮絲水潤修護', duration: 90, price: 1200 },
      { name: '[髮絲保養]髮絲水潤修護', duration: 90, price: 1200 },
      { name: '結構式護髮', duration: 120, price: 1800 }
    ];

    // 行事曆封鎖時段的識別關鍵字（這些名稱不計入業績與 CRM）
    const BLOCKED_SLOT_KEYWORDS = ['不約', '卡'];
    const safeParse = (value, fallback) => {
      try { return value ? JSON.parse(value) : fallback; }
      catch (error) { return fallback; }
    };

    const fixedExpensesUI = {
      data() {
        return {fixedRules:[], fixedOwner:'', fixedRevision:0, fixedBusy:false, fixedReady:false,
          fixedImport:null, fixedVerified:false, fixedError:'', fixedDraft:null, fixedNotice:''};
      },
      computed:{
        fixedMonth(){ return this.operatingToday.slice(0,7); },
        fixedPending(){return !!this.fixedOwner && (!this.fixedVerified || !this.online || !!this.fixedError);},
        autoExpenses(){return this.filteredExpenses.filter(e=>e.accruedSalary || e.accruedFixed);},
        autoTotal(){return this.autoExpenses.reduce((n,e)=>n+Number(e.amount),0);},
        estimatedSalary(){return this.autoExpenses.filter(e=>e.accruedSalary).reduce((sum,e)=>sum+Number(e.amount),0);},
        missingSalaryMonths(){
          const prefix = this.activeTab==='report' && this.reportViewMode==='annual' || this.selectedMonth==='All'
            ? String(this.selectedYear) : this.salaryPeriod;
          const months=new Set(this.accountingOrders.filter(o=>o.date?.startsWith(prefix+'-') &&
            o.date<'2026-12-01' && o.paymentMethod!=='儲值進帳' && Number(o.amount)>0 &&
            o.customerName && !this.isBlockedSlot(o.customerName)).map(o=>o.date.slice(0,7)));
          for(const e of this.expenses) if(e.category==='薪資' && Number(e.amount)>0) months.delete(e.date?.slice(0,7));
          return [...months].sort();
        },
        salaryNote(){
          const months=this.missingSalaryMonths;
          return months.length ? '淨利暫估 · '+months.map(m=>Number(m.slice(5))+' 月').join('、')+'未見薪資支出' : '';
        },
        entryMonth(){
          return this.selectedMonth==='All' ? '' : this.salaryPeriod;
        },
        missingFixed(){
          const snapshot=this.fixedImport;
          if(!this.fixedReady || !snapshot || snapshot.owner_id!==this.fixedOwner) return [];
          const key=s=>s.normalize('NFKC').replace(/\s/g,'').toLowerCase();
          return snapshot.rules.filter(r=>!this.fixedRules.some(x=>x.id===r.id || key(x.name)===key(r.name)));
        },
        currentFixedRules(){ return this.fixedRules.filter(r=>!r.end || r.end>=this.fixedMonth); },
        waivedFixed(){
          if(!this.fixedMonth.startsWith(this.cloudOrdersPeriod.slice(0,-1)) || this.expenseMatch) return [];
          const query=this.expenseSearchQuery.trim().toLowerCase();
          return this.currentFixedRules.filter(r=>Array.isArray(r.waivedMonths) && r.waivedMonths.includes(this.fixedMonth)
            && (this.expenseFilterCategory==='All' || r.category===this.expenseFilterCategory)
            && (r.category+' '+r.name).toLowerCase().includes(query)
            && !this.expenses.some(e=>e.id==='fixed:'+r.id+':'+this.fixedMonth));
        },
        fixedSkipped(){ return this.salaryProjection.skipped.filter(s=>s.month.startsWith(this.cloudOrdersPeriod.slice(0,-1))); },
        costStatus(){return this.costWarning(this.reportSettlementPrefix);},
        annualCostStatus(){return this.costWarning(String(this.selectedYear));}
      },
      watch:{
        'authUser.id':function(){ this.changeFixedOwner(); },
        fixedDraft(value){ if(value) this.$nextTick(()=>this.$refs.fixedDialog?.showModal()); },
        online(value){ if(value) this.refreshFixed(); },
        expenseToolsPanel(value){ if(value==='more') this.refreshFixed(); }
      },
      mounted(){
        this.changeFixedOwner();
        window.addEventListener('focus',this.refreshFixed);
        document.addEventListener('visibilitychange',this.refreshFixed);
        this._fixedTimer=setInterval(this.refreshFixed,90000);
      },
      beforeUnmount(){
        clearInterval(this._fixedTimer);
        window.removeEventListener('focus',this.refreshFixed);
        document.removeEventListener('visibilitychange',this.refreshFixed);
      },
      methods:{
        payFixed(row){
          const e=this.salaryProjection.rows.find(x=>x.accruedFixed && x.id===row.id);
          if(!e || !this.editableFixed(e)) return this.showToast('設定已更新，請重新選擇付款項目','info');
          if(this.newExpenseDraftDirty){this.showExpenseForm=true;this.showToast('請先完成目前的支出草稿','info');return;}
          Object.assign(this.newExpense,{date:this.operatingToday,category:e.category,amount:e.amount,notes:e.notes,paymentMethod:'非現金'});
          this.expensePresetDefaults=null;
          this.expenseLink=e.id;
          this.showExpenseForm=true;
        },
        async setFixedWaiver(rule, waive){
          if(!rule || !this.fixedReady || this.fixedBusy || this.fixedPending || this.fixedDraft) return;
          const month=this.fixedMonth;
          const id='fixed:'+rule.id+':'+month;
          const eligible=waive ? this.salaryProjection.rows.some(e=>e.accruedFixed && e.id===id)
            : this.waivedFixed.includes(rule);
          if(!eligible || !this.currentFixedRules.includes(rule)) return this.showToast('請重新核對固定支出','info');
          const months=(rule.waivedMonths || []).filter(m=>m!==month);
          if(waive) months.push(month);
          const rules=this.fixedRules.map(r=>r===rule ? {...r,waivedMonths:months} : r);
          const owner=this.fixedOwner, revision=this.fixedRevision;
          await this.requestFixed(rules);
          if(owner===this.fixedOwner && this.fixedVerified && this.fixedRevision===revision+1)
            this.showToast(rule.name+' · '+month+(waive?' 免繳，其他月份不變':' 已恢復預估'));
        },
        editableFixed(e){
          return e.accruedFixed && e.date.startsWith(this.fixedMonth) && this.currentFixedRules.find(r=>'fixed:'+r.id+':'+this.fixedMonth===e.id);
        },
        async openFixedCost(e){
          const rule=this.editableFixed(e);
          if(!rule) return;
          this.expenseToolsPanel='more';
          await this.$nextTick();
          const panel=document.querySelector('details.fixed-manager');
          if(panel){panel.open=true; this.editFixed(rule);}
        },
        costWarning(prefix){
          const review=this.salaryProjection.skipped.some(s=>s.review && s.month.startsWith(prefix));
          const pending=this.fixedPending && (prefix.length===4?prefix>='2026':prefix>='2026-12');
          return [review?'同名支出待核對':'',pending?'淨利暫估':''].filter(Boolean).join(' · ');
        },
        changeFixedOwner(){
          const owner=this.authUser?.id || '';
          if(owner===this.fixedOwner) return;
          this.fixedOwner=owner;
          this.fixedRules=[]; this.fixedRevision=0; this.fixedReady=false;
          this.fixedVerified=false; this.fixedImport=null;
          this.fixedDraft=null; this.fixedError=''; this.fixedBusy=false; this.fixedNotice='';
          if(!owner) return;
          try {
            const cached=JSON.parse(localStorage.getItem('momo_fixed_v1:'+owner));
            if(cached) this.acceptFixed(cached);
          } catch {}
          this.refreshFixed();
        },
        acceptFixed(row){
          if(row.owner_id!==this.fixedOwner || !Array.isArray(row.rules) ||
             !Number.isSafeInteger(row.revision) || row.revision<this.fixedRevision) throw Error('版本不符');
          this.fixedRules=row.rules;
          this.fixedRevision=row.revision;
          this.fixedReady=true;
          try { localStorage.setItem('momo_fixed_v1:'+this.fixedOwner,JSON.stringify(row)); } catch {}
        },
        async refreshFixed(){
          if(!this.fixedOwner || this.fixedBusy || document.hidden || !this.online || !this.authConfig.configured || !this.authSession?.access_token) return;
          await this.requestFixed();
        },
        async requestFixed(rules=null){
          const owner=this.fixedOwner;
          if(!owner || this.authUser?.id!==owner || this.fixedBusy || !this.online) return;
          const revision=this.fixedRevision;
          this.fixedBusy=true;
          // Keep the last failure visible until a successful read.
          try {
            const method=!rules?'GET':revision?'PATCH':'POST';
            const query=method==='POST'?'':'owner_id=eq.'+encodeURIComponent(owner)+(rules?'&revision=eq.'+revision:'');
            const body=rules ? {revision:revision+1,rules,...(!revision?{owner_id:owner}:{})} : null;
            const send=()=>this.fetchWithTimeout(this.authConfig.supabaseUrl+'/rest/v1/fixed_expense_settings?'+query,{
              method,cache:'no-store',headers:{...this.supabaseHeaders(this.authSession.access_token),Prefer:'return=representation'},
              body:body?JSON.stringify(body):undefined
            },12000);
            let response=await send();
            if(response.status===401 && await this.refreshSupabaseSession() && this.authUser?.id===owner) response=await send();
            if(!response.ok) throw Error('同步失敗');
            const data=await response.json();
            if(owner!==this.fixedOwner) return;
            if(!Array.isArray(data) || data.length>1 || (rules && !data.length)) throw Error('版本已變更');
            this.acceptFixed(data[0] || {owner_id:owner,revision:0,rules:[]});
            this.fixedVerified=true; this.fixedError="";
            if(rules){ this.fixedDraft=null; this.fixedNotice='已同步固定支出設定'; }
          } catch {
            if(owner===this.fixedOwner) this.fixedVerified=false;
            if(owner===this.fixedOwner) this.fixedError=rules?'未確認儲存，請重新讀取後核對，避免覆蓋其他裝置。':'固定支出尚未更新，暫用本機設定。';
          } finally { if(owner===this.fixedOwner) this.fixedBusy=false; }
        },
        editFixed(rule){
          this.fixedNotice='';
          this.fixedDraft={name:'',category:'房租',amount:null,start:this.fixedMonth,end:'',every:1,...rule,
            start:rule?.start>this.fixedMonth?rule.start:this.fixedMonth,revision:this.fixedRevision};
        },
        saveFixed(stop=false){
          const d=this.fixedDraft;
          if(!d || !this.fixedReady || this.fixedBusy) return;
          const warn=message=>{this.fixedNotice=message;};
          if(d.revision!==this.fixedRevision) return warn('另一台裝置已更新設定，請取消後重新編輯');
          const current=this.fixedMonth;
          const name=d.name.trim();
          if(!stop && /^(?:(?:MOMO|摸摸頭|本月)\s*)?(?:薪資|薪水)$/i.test(name))
            return warn('MOMO 薪資已自動計算，不需重複新增');
          const valid=m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m);
          if(!stop && (!name || !Number.isSafeInteger(d.amount) || d.amount<=0 || !valid(d.start) ||
            d.start<current || (d.end && (!valid(d.end)||d.end<d.start)))) return warn('請填名稱、正整數金額和有效起訖月份');
          const old=this.currentFixedRules.find(r=>r.id===d.id);
          const rules=this.fixedRules.filter(r=>r!==old);
          if(old && old.start<current){
            const previous=new Date(Date.UTC(+current.slice(0,4),+current.slice(5)-2,1)).toISOString().slice(0,7);
            const history={...old,end:previous};
            if(old.waivedMonths) history.waivedMonths=old.waivedMonths.filter(m=>m<current);
            rules.push(history);
          }
          if(!stop){
            const normalize=s=>s.normalize('NFKC').replace(/\s/g,'').toLowerCase();
            if(rules.some(r=>normalize(r.name)===normalize(name) && (!r.end || r.end>=d.start) && (!d.end || r.start<=d.end)))
              return warn('已有同名固定支出，請編輯原項目');
            const keepAnchor=old && old.every===d.every && d.start===current && old.start<=current;
            rules.push({id:old?.id || crypto.randomUUID(),name,amount:d.amount,category:d.category,
              ...(keepAnchor && old.waivedMonths?.includes(current)?{waivedMonths:[current]}:{}),
              start:d.start,end:d.end || '',every:d.every,anchor:keepAnchor?old.anchor:d.start});
          }
          this.fixedNotice='';
          return this.requestFixed(rules);
        }
      }
    };

    const studioFlow = {
      data(){ return { flowBack:null, stockNoticeTop:false, flowActions:[], savingRow:null, swipeKey:'', numericEntry:false, stockLimit:30,expenseLimit:30,pinnedStock:null,searchWaiting:false,searchTerm:'' }; },
      directives:{
        growList:{
          mounted(el,{value}){
            if(!window.IntersectionObserver)return;
            el._more=new IntersectionObserver(entries=>{
              if(el.isConnected&&entries.some(entry=>entry.isIntersecting))value();
            },{rootMargin:'380px'});
            el._more.observe(el);
          },
          unmounted(el){el._more?.disconnect();}
        }
      },
      computed:{
        steadyStock(){
          if(!this.pinnedStock)return this.filteredInventory;
          const current=new Map(this.inventory.map(item=>[item.id,item]));
          return this.pinnedStock.map(id=>current.get(id)).filter(Boolean);
        },
        stockWindow(){return this.steadyStock.slice(0,this.stockLimit);},
        expenseWindow(){
          let left=this.expenseLimit;
          const groups=[];
          for(const group of this.groupedExpenses){
            const fullCount=group.expenses.length;
            const count=this.collapsedExpenseDates[group.date]?0:fullCount;
            if(left<=0)return {groups,more:true};
            groups.push({...group,fullCount,expenses:group.expenses.slice(0,Math.min(count,left))});
            left-=count;
            if(left<0)return {groups,more:true};
          }
          return {groups,more:false};
        }
      },
      watch:{
        activeTab(){
          this.interruptTouch();
          this.pinnedStock=null;
        },
        inventorySearchQuery:'resetStockWindow',inventoryFilterMode:'resetStockWindow',
        expenseSearchQuery(){this.expenseLimit=30;},
        expenseFilterCategory(){this.expenseLimit=30;},
        studioMode(mode){
          clearTimeout(this._searchDelay);
          this.searchWaiting=false;
          this.searchTerm=mode?this.studioQuery:'';
          // Drop cached references to the full search results when the palette closes.
          if(!mode)void this.searchMatches;
        },
        selectedMonth:'resetPeriodWindow',
        selectedYear:'resetPeriodWindow'
      },
      mounted(){
        window.addEventListener('keydown',this.flowKeys,true);
        this.bindTouch(true);
        this._foldSwipe=()=>{if(this.swipeKey&&!this._touchFlow?.drag)this.swipeKey='';};
        window.addEventListener('scroll',this._foldSwipe,{passive:true});
        window.addEventListener('scroll',this.followReportScroll,{passive:true});
      },
      beforeUnmount(){
        this.bindTouch(false);
        this._endPull?.();
        cancelAnimationFrame(this._frameCheck);
        clearTimeout(this._liteTimer);
        document.body.classList.remove('flow-lite');
        clearTimeout(this._stockIdle);
        clearTimeout(this._searchDelay);
        window.removeEventListener('keydown',this.flowKeys,true);
        window.removeEventListener('scroll',this._foldSwipe);
        window.removeEventListener('scroll',this.followReportScroll);
        this.cancelFlow();
      },
      methods:{
        resetPeriodWindow(){
          this.swipeKey='';
          this.expenseLimit=30;
          for(const tab of ['orders','expenses','report','dashboard'])delete this.tabOffsets[tab];
        },
        interruptTouch(){
          if(this._press)this._ignoreTap=performance.now()+450;
          this.cancelFlow();
          this._endPull?.();
          this._blurScroll=null;
          const drag=this._touchFlow;
          this._touchFlow=null;
          if(drag){
            if(drag.mode==='row')this.suppressSlideClick(drag.bar);
            drag.panel.style.translate='';
            drag.shade?.style.removeProperty('--shade');
            drag.panel.classList.remove('edge-moving');
            drag.bar.parentElement?.classList.remove('row-dragging');
            drag.bar.parentElement?.style.removeProperty('--reveal');
          }
          this.swipeKey='';
        },
        sampleFrames(){
          if(innerWidth>=768||this._frameCheck||this._liteTimer||document.hidden)return;
          let last=performance.now(),slow=0,left=18;
          const check=()=>{
            this._frameCheck=0;
            if(document.hidden)return;
            const now=performance.now();
            if(now-last>42)slow++;
            last=now;
            if(slow>=3){
              document.body.classList.add('flow-lite');
              this._liteTimer=setTimeout(()=>{
                document.body.classList.remove('flow-lite');
                this._liteTimer=0;
              },12000);
            }else if(--left)this._frameCheck=requestAnimationFrame(check);
          };
          this._frameCheck=requestAnimationFrame(check);
        },
        // Only listen for a cancellable pull on a sheet already at its upper edge.
        sheetPullStart(e){
          this._endPull?.();
          const t=e.target,body=t.closest('.momo-dialog-body,.momo-more-body');
          if(innerWidth>=768||!body||body.scrollTop>0||e.touches.length!==1||
            t.closest('button,a,input,select,textarea,label,[contenteditable]')||
            document.activeElement?.matches('input,textarea'))return;
          const panel=body.closest('.ios-sheet');
          if(!panel||panel.matches('.momo-dialog--auth')||panel.closest('.momo-confirm-overlay')||
             panel.querySelector('.cloud-conflict-header,.cloud-restore-header'))return;
          const close=panel.querySelector('.momo-dialog-close,.momo-settings-close');
          if(!close)return;
          const {clientX:x,clientY:y}=e.touches[0];
          let distance=0;
          const end=ev=>{
            body.removeEventListener('touchmove',move);
            body.removeEventListener('touchend',end);
            body.removeEventListener('touchcancel',end);
            this._endPull=null;
            if(!distance)return;
            const last=panel.style.translate;
            panel.style.translate='';
            if(ev?.type==='touchend'&&distance>88&&body.scrollTop<=0&&panel.isConnected)close.click();
            else this.iosMotion(panel,last,'0 0');
          };
          const move=ev=>{
            const point=ev.touches[0],dy=point.clientY-y;
            if(!ev.cancelable||ev.touches.length!==1||body.scrollTop>0||dy<=0||dy<Math.abs(point.clientX-x)*1.4)return end();
            ev.preventDefault();
            distance=dy;
            panel.style.translate='0 '+Math.min(180,dy*.7)+'px';
          };
          this._endPull=end;
          body.addEventListener('touchmove',move,{passive:false});
          body.addEventListener('touchend',end);
          body.addEventListener('touchcancel',end);
        },
        rowAnchor(id){
          return document.querySelector('[data-flow-id="'+CSS.escape(String(id))+'"]');
        },
        rememberRemoval(id){
          this._removal={id:String(id),tab:this.activeTab,time:performance.now()};
        },
        settleRemoval(el){
          const pending=this._removal;
          if(!pending||pending.id!==el.dataset.flowId||pending.tab!==this.activeTab||performance.now()-pending.time>60000)return;
          this._removal=null;
          const rows=[...document.querySelectorAll('[data-flow-id]')];
          const index=rows.indexOf(el),next=rows[index+1]||rows[index-1];
          if(!next||index<0)return;
          const y=el.getBoundingClientRect().top;
          this.$nextTick(()=>{
            if(!next.isConnected||this.activeTab!==pending.tab||this.rowAnchor(pending.id))return;
            const top=next.getBoundingClientRect().top;
            if(y<80)window.scrollBy({top:top-80,behavior:'instant'});
            if(top<innerHeight)this.iosMotion(next,'0 8px','0 0',145);
          });
        },
        resetStockWindow(){this.pinnedStock=null;this.stockLimit=30;},
        stepStock(item,delta){
          if(!this.pinnedStock)this.pinnedStock=this.filteredInventory.map(row=>row.id);
          clearTimeout(this._stockIdle);
          this._stockIdle=setTimeout(()=>{this.pinnedStock=null;},950);
          return delta===null?this.refillInventoryToSafety(item):this.adjustStock(item,delta);
        },
        pauseSearch(){
          clearTimeout(this._searchDelay);
          this.searchWaiting=true;
        },
        queueSearch(e){
          this.pauseSearch();
          if(e.isComposing||e.target.composing)return;
          this._searchDelay=setTimeout(()=>this.applySearch(),100);
        },
        applySearch(){
          clearTimeout(this._searchDelay);
          this.searchWaiting=false;
          this.searchTerm=this.studioQuery;
          this.changeSearchPage(-1);
        },
        bindTouch(on){
          const bind=on?'addEventListener':'removeEventListener';
          for(const type of ['pointerdown','pointermove','pointerup','pointercancel','click']){
            document[bind](type,this.touchFlow,true);
          }
          document[bind]('touchstart',this.sheetPullStart,{passive:true,capture:true});
          for(const event of ['focusin','focusout'])document[bind](event,this.trackInput);
          window[bind]('blur',this.interruptTouch);
          window[bind]('pagehide',this.interruptTouch);
          document[bind]('visibilitychange',this.interruptTouch);
          for(const event of ['scroll','resize'])window.visualViewport?.[bind](event,this.queueViewport);
          if(!on){
            this.interruptTouch();
            cancelAnimationFrame(this._viewportFrame);
            clearTimeout(this._swipeTimer);
            cancelAnimationFrame(this._inputFrame);
            this._swipeTarget=null;
          }
        },
        trackInput(){
          cancelAnimationFrame(this._inputFrame);
          this._inputFrame=requestAnimationFrame(()=>{
            const el=document.activeElement;
            this.numericEntry=innerWidth<768 && el?.matches('input[type=number],input[inputmode=numeric],input[inputmode=decimal]');
          });
        },
        queueViewport(e){
          if(e.type==='resize')this._checkField=true;
          if(this._viewportFrame)return;
          this._viewportFrame=requestAnimationFrame(()=>{
            this._viewportFrame=0;
            this.keyboardSpace(this._checkField);
            this._checkField=false;
          });
        },
        keyboardSpace(checkField){
          const v=window.visualViewport;
          if(!v||v.scale!==1)return;
          const root=document.getElementById('app');
          const gap=Math.max(0,innerHeight-v.height-v.offsetTop);
          const typing=innerHeight-v.height>90;
          const field=document.activeElement;
          const b=typing&&checkField&&field?.matches('input,textarea')?field.getBoundingClientRect():null;
          if(typing||root.classList.contains('typing')){
            root.style.setProperty('--kb',(typing?gap:0)+'px');
            root.style.setProperty('--view-height',v.height+'px');
            root.classList.toggle('typing',typing);
          }
          if(b&&(b.bottom>v.offsetTop+v.height-132||b.top<v.offsetTop+72)){
            field.scrollIntoView({block:'center',behavior:'instant'});
          }
        },
        finishNumeric(){
          if(document.activeElement?.matches('input'))document.activeElement.blur();
        },
        stopMotion(el){
          el.getAnimations().filter(a=>a.id==='ios-flow').forEach(a=>a.cancel());
        },
        iosMotion(el,from,to,ms=215){
          if(!el)return;
          this.stopMotion(el);
          if(el.childElementCount>28||document.body.classList.contains('flow-lite')||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
          el.animate([{translate:from},{translate:to}],{id:'ios-flow',duration:ms,easing:'cubic-bezier(.2,.86,.32,1.12)'});
        },
        beginSlide(e){
          const t=e.target;
          if(t.closest('input,select,textarea,.swipe-actions,.momo-toast-close,[contenteditable]'))return;
          const toast=t.closest('.momo-toast');
          const row=t.closest('button[data-swipe]:not(:disabled)');
          const edge=t.closest('.ios-edge');
          const node=toast||edge||row;
          if(!node)return;
          const panel=edge?(document.querySelector('.crm-customer-card--expanded')||document.querySelector('main>div,main>section')):node;
          if(!panel)return;
          this.stopMotion(panel);
          this._touchFlow={panel,bar:node,id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp,
            mode:toast?'toast':edge?'back':'row',open:row&&this.swipeKey===row.dataset.swipe};
        },
        slideStep(p,e,dx,dy){
          const vertical=p.mode==='toast',d=vertical?dy:dx;
          if(e.type==='pointermove'){
            if(!p.drag){
              if(Math.max(Math.abs(dx),Math.abs(dy))<9)return;
              if(Math.abs(d)<1.25*Math.abs(vertical?dx:dy)||
                 (p.mode==='row'&&!p.open&&dx>0)){
                this._touchFlow=null;
                if(p.mode==='row'){
                  this.swipeKey='';
                  this.suppressSlideClick(p.bar);
                }
                return;
              }
              p.drag=true;
              if(p.mode==='row'){
                p.bar.parentElement.classList.add('row-dragging');
                this.swipeKey=p.bar.dataset.swipe;
              }
              if(p.mode==='back')p.panel.classList.add('edge-moving');
              p.bar.setPointerCapture?.(e.pointerId);
            }
            const x=p.mode==='back'?Math.max(0,dx):Math.max(-150,Math.min(0,dx-(p.open?140:0)));
            if(p.mode==='row')p.bar.parentElement.style.setProperty('--reveal',Math.max(0,140+x)+'px');
            p.panel.style.translate=vertical?'0 '+Math.min(0,d)+'px':x+'px 0';
            return;
          }
          this._touchFlow=null;
          if(!p.drag){
            if(p.mode==='row'&&e.type==='pointercancel')this.swipeKey='';
            return;
          }
          p.panel.classList.remove('edge-moving');
          p.bar.parentElement?.classList.remove('row-dragging');
          p.bar.parentElement?.style.removeProperty('--reveal');
          const last=p.panel.style.translate;
          p.panel.style.translate='';
          this.suppressSlideClick(p.bar);
          const up=e.type==='pointerup' && p.panel.isConnected;
          if(p.mode==='row'){
            const open=up&&dx<(p.open?35:-42);
            this.swipeKey=open?p.bar.dataset.swipe:'';
            this.iosMotion(p.panel,last,open?'-140px 0':'0 0');
          }else if(up&&vertical&&dy< -34)this.closeToast();
          else if(up&&p.mode==='back'&&(dx>Math.min(innerWidth*.32,112)||(dx>35&&dx/Math.max(1,e.timeStamp-p.time)>.65))){
            if(this.expandedCrmCustomerName&&!this.flowBack?.query)this.toggleCrmCustomer(this.expandedCrmCustomerName);
            else this.returnFlow();
          }else this.iosMotion(p.panel,last,'0 0');
        },
        suppressSlideClick(node){
          this._swipeTarget=node;
          this._swipeUntil=performance.now()+450;
          clearTimeout(this._swipeTimer);
          this._swipeTimer=setTimeout(()=>{this._swipeTarget=null;},480);
        },
        touchFlow(e){
          if(e.type==='click'){
            if(!this._swipeTarget && this.swipeKey && e.target.closest('[data-swipe]')?.dataset.swipe===this.swipeKey){
              this.stopMotion(e.target.closest('[data-swipe]'));
              this.swipeKey='';e.stopImmediatePropagation();e.preventDefault();
            }
            if(e.detail && this._swipeTarget?.contains(e.target) && performance.now()<this._swipeUntil){
              e.stopImmediatePropagation();e.preventDefault();
            }
            this._swipeTarget=null;
            return;
          }
          if(e.type==='pointerdown'){
            // Suppress only the compatibility click from a drag, never the next tap.
            this._ignoreTap=0;
            this._swipeTarget=null;
            if(!e.isPrimary)return this.interruptTouch();
            if(this._touchFlow)this.interruptTouch();
            this.sampleFrames();
            if(innerWidth>=768||e.button!==0)return;
            const target=e.target;
            if(target.closest('.momo-dialog-body, .crm-profile-panel')&&!target.closest('button,input,textarea,select,label')){
              this._blurScroll={y:e.clientY,id:e.pointerId};
            }
            if(!target.closest('.swipe-actions')&&target.closest('[data-swipe]')?.dataset.swipe!==this.swipeKey)this.swipeKey='';
            const bar=target.closest('.ios-sheet-handle,.momo-dialog-header,.momo-settings-header,.momo-more-header,.quick-sheet .studio-line');
            if(!bar)return this.beginSlide(e);
            if(target.closest('button,input,select,textarea,a'))return;
            const panel=bar.closest('.ios-sheet,.quick-sheet');
            if(!panel||panel.closest('.momo-confirm-overlay')||panel.matches('.momo-dialog--auth')||panel.querySelector('.cloud-conflict-header,.cloud-restore-header'))return;
            const close=panel.querySelector('.momo-dialog-close,.momo-settings-close,.studio-line button,.service-config-header button[aria-label]');
            if(!close)return;
            if(e.pointerType==='mouse')e.preventDefault();
            this._touchFlow={panel,close,bar,id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp,
              height:panel.offsetHeight,shade:panel.matches('dialog')?null:panel.parentElement};
            bar.setPointerCapture?.(e.pointerId);
            return;
          }
          if(this._blurScroll?.id===e.pointerId){
            if(e.type==='pointercancel'||Math.abs(e.clientY-this._blurScroll.y)>24){
              const field=document.activeElement;
              if(field?.matches('input,textarea'))field.blur();
              this._blurScroll=null;
            }else if(e.type==='pointerup')this._blurScroll=null;
          }
          const p=this._touchFlow;
          if(!p||p.id!==e.pointerId)return;
          const dx=e.clientX-p.x,dy=e.clientY-p.y;
          if(p.mode)return this.slideStep(p,e,dx,dy);
          if(e.type==='pointermove'){
            if(!p.drag){
              if(Math.max(Math.abs(dx),Math.abs(dy))<8)return;
              if(Math.abs(dy)<Math.abs(dx)*1.2){this._touchFlow=null;return;}
              p.drag=true;
            }
            p.panel.style.translate='0 '+(dy<0?Math.max(-30,dy*.2):dy*.82)+'px';
            if(p.shade)p.shade.style.setProperty('--shade',Math.max(.08,.42-.4*Math.max(0,dy)/p.height));
            return;
          }
          this._touchFlow=null;
          const last=p.panel.style.translate;
          p.panel.style.translate='';
          p.shade?.style.removeProperty('--shade');
          if(!p.panel.isConnected)return;
          const pull=p.drag&&e.type==='pointerup'&&Math.abs(dy)>Math.abs(dx);
          const fast=dy>30&&dy/Math.max(1,e.timeStamp-p.time)>.68;
          if(pull&&(dy>78||fast)){
            if(p.panel.classList.contains('ios-tall')&&dy<160&&!fast){
              p.panel.classList.remove('ios-tall');
              p.panel.classList.add('ios-half');
            }else p.close.click();
          }else if(pull&&dy< -40&&!p.panel.matches('dialog')){
            p.panel.classList.remove('ios-half');
            p.panel.classList.add('ios-tall');
          }
          if(last)this.iosMotion(p.panel,last,'0 0');
        },
        flowKeys(e){
          if(e.isComposing || e.keyCode===229 || document.querySelector('dialog[open]'))return;
          const layers=Array.from(document.querySelectorAll('.momo-dialog-overlay,.momo-more-overlay')).filter(n=>n.getClientRects().length);
          if(!layers.length){
            if(this.crmCurrentCustomer){
              if(e.key==='Escape'&&!e.repeat){
                e.preventDefault();
                if(e.target.matches('input,textarea,select'))e.target.blur();
                else this.toggleCrmCustomer(this.expandedCrmCustomerName);
              }else if(e.key==='Tab'){
                const panel=document.querySelector('.crm-profile-panel');
                const nodes=Array.from(panel?.querySelectorAll('button,input,select,textarea,summary')||[])
                  .filter(node=>!node.disabled&&node.tabIndex>=0&&node.getClientRects().length);
                if(nodes.length&&(!nodes.includes(e.target)||e.target===(e.shiftKey?nodes[0]:nodes.at(-1)))){
                  e.preventDefault();
                  (e.shiftKey?nodes.at(-1):nodes[0]).focus();
                }
              }
              return;
            }
            if(e.altKey && e.code==='KeyN' && !e.repeat && !e.target.closest('input,textarea,select,[contenteditable]')){
              e.preventDefault();this.openStudio('快速新增');
            }
            return;
          }
          if(layers.length!==1)return;
          const layer=layers[0], form=layer.querySelector('form[data-entry]');
          if(!form && !layer.matches('.momo-more-overlay'))return;
          if(e.key==='Escape' && !e.repeat){e.preventDefault();layer.click();}
          if(form && (e.ctrlKey||e.metaKey) && e.key==='Enter' && form.contains(e.target)){
            e.preventDefault();
            if(!e.repeat && !form.querySelector('button[type=submit]:disabled'))form.requestSubmit();
          }
          if(e.key==='Tab'){
            const nodes=[...layer.querySelectorAll('input,select,textarea,button,[tabindex]')].filter(n=>!n.disabled&&n.tabIndex>=0&&n.getClientRects().length);
            if(!nodes.length)return;
            if(!nodes.includes(e.target)||e.target===(e.shiftKey?nodes[0]:nodes.at(-1))){
              e.preventDefault();(e.shiftKey?nodes.at(-1):nodes[0]).focus();
            }
          }
        },
        cancelFlow(){clearTimeout(this._pressTimer);this._press?.label?.removeAttribute('data-preview');this._press=null;},
        startFlow(e,kind){
          this.cancelFlow();
          if(!e.isPrimary||e.button!==0)return;
          this._press={x:e.clientX,y:e.clientY,id:e.pointerId,kind,moved:false};
          (e.target.closest('button')||e.currentTarget).setPointerCapture?.(e.pointerId);
          if(kind==='month'){
            this._press.label=e.currentTarget.querySelector('.mobile-month-label');
            return;
          }
          const anchor=e.currentTarget.getBoundingClientRect();
          this._pressTimer=setTimeout(()=>{
            this.flowActions={
              dashboard:['回到本月','抓行事曆'],orders:['記業績','搜尋業績'],
              expenses:['記支出','搜尋支出'],more:['顧客','庫存','報表','安全']
            }[kind];
            this.cancelFlow();
            this._ignoreTap=performance.now()+750;
            this.$nextTick(()=>{
              const menu=this.$refs.flowMenu;
              if(!menu)return;
              menu.showModal();
              menu.style.left=Math.max(10,Math.min(innerWidth-menu.offsetWidth-10,anchor.left+anchor.width/2-menu.offsetWidth/2))+'px';
              menu.style.top=Math.max(8,anchor.top-menu.offsetHeight-8)+'px';
            });
          },520);
        },
        moveFlow(e){
          const p=this._press;
          if(!p||p.id!==e.pointerId)return;
          const dx=e.clientX-p.x,dy=e.clientY-p.y;
          if(!p.moved&&Math.hypot(dx,dy)>10){
            p.moved=true;
            clearTimeout(this._pressTimer);
          }
          if(p.label){
            if(Math.abs(dx)<14||Math.abs(dx)<Math.abs(dy)*1.6)return p.label.removeAttribute('data-preview');
            const step=dx<0?1:-1,year=Number(this.selectedYear);
            const date=new Date(year,Number(this.selectedMonth)-1+step,1);
            const preview=this.annualNavigation||this.selectedMonth==='All'?(year+step)+'年':date.getFullYear()+' / '+(date.getMonth()+1);
            if(p.label.dataset.preview!==preview)p.label.dataset.preview=preview;
          }
        },
        endFlow(e){
          const p=this._press;
          if(!p||p.id!==e.pointerId)return;
          this.cancelFlow();
          const dx=e.clientX-p.x,dy=e.clientY-p.y;
          if(e.type==='pointercancel'||p.moved||Math.hypot(dx,dy)>10)this._ignoreTap=performance.now()+450;
          if(e.type==='pointercancel')return;
          if(p.kind==='month'&&Math.abs(dx)>46&&Math.abs(dx)>Math.abs(dy)*1.6){
            this.shiftMonth(dx<0?1:-1);
          }
        },
        blockFlowClick(e){
          if(e.detail && performance.now()<this._ignoreTap){e.preventDefault();e.stopPropagation();}
          this._ignoreTap=0;
        },
        runFlow(label){
          this.$refs.flowMenu.close();
          this._ignoreTap=0;
          if(label==='抓行事曆')return document.querySelector('.mobile-sync-button')?.click();
          if(label==='回到本月'){
            this.visitTab('dashboard');
            [this.selectedYear,this.selectedMonth]=this.operatingToday.split('-');
            return;
          }
          if(label.startsWith('記'))return this.studioPick({kind:'add',item:label.slice(1)});
          if(label.startsWith('搜尋')){
            const tab=label==='搜尋業績'?'orders':'expenses';
            const reveal=()=>{const input=document.querySelector('.momo-'+tab+'-page input[type=search]');input?.focus();input?.scrollIntoView({block:'center'});};
            if(this.activeTab!==tab){this._focusList=reveal;this.activeTab=tab;}
            else this.$nextTick(reveal);
            if(tab==='expenses')this.expenseToolsPanel='filter';
            return;
          }
          this.visitTab({顧客:'crm',庫存:'inventory',報表:'report',安全:'safety'}[label]);
        },
        async commitEdit(kind,row){
          if(this.savingRow!==null)return;
          this.savingRow=row.id;
          const top=this.rowAnchor(row.id)?.getBoundingClientRect().top;
          try{
            if(await this['save'+kind+'Draft'](row)){
              await this.$nextTick();
              const el=this.rowAnchor(row.id);
              if(el&&top>=75&&top<innerHeight-100)window.scrollBy({top:el.getBoundingClientRect().top-top,behavior:'instant'});
              this.flashRow(row.id);
            }
          }finally{this.savingRow=null;}
        },
        flashRow(id){
          this.$nextTick(()=>requestAnimationFrame(()=>{
            const el=document.querySelector('[data-flow-id="'+CSS.escape(String(id))+'"]');
            if(!el)return;
            const bounds=el.getBoundingClientRect();
            if(bounds.top<70||bounds.bottom>innerHeight-96)el.scrollIntoView({block:'center',behavior:'instant'});
            el.classList.add('just-saved');
            setTimeout(()=>el.classList.remove('just-saved'),1500);
          }));
        },
        revealEditor(node){
          requestAnimationFrame(()=>{
            if(!node.isConnected)return;
            const rect=node.getBoundingClientRect();
            const bottom=(document.querySelector('.mobile-primary-nav')?.getBoundingClientRect().top || innerHeight)-12;
            if(rect.top<70 || rect.bottom>bottom)
              window.scrollBy({top:rect.top-84,behavior:'instant'});
          });
        },
        focusEntry(form,kind){
          const field=kind==='order' && !this.isTopupForm ? this.$refs.customerNameInput :
            form.querySelector(kind==='expense'||this.isTopupForm && kind==='order'?'input[type=number]':'input[type=text],input:not([type])');
          (field || form.querySelector('input'))?.focus({preventScroll:true});
        },
        revealPayment(button){
          if(innerWidth>=768)return;
          const form=button.closest('form');
          this.$nextTick(()=>requestAnimationFrame(()=>{
            if(!form?.isConnected)return;
            const group=form.querySelector('.entry-payment');
            const bar=form.querySelector('.daily-form-actions');
            if(!group||!bar)return;
            const gap=group.getBoundingClientRect().bottom-bar.getBoundingClientRect().top+12;
            if(gap>0)form.scrollBy({top:Math.min(gap,group.offsetTop-form.scrollTop),behavior:'instant'});
          }));
        },
        placeUndo(e){
          this.stockNoticeTop=e.currentTarget.getBoundingClientRect().bottom>innerHeight-190;
        },
        rememberSearch(kind){
          const tab={customer:'crm',order:'orders',expense:'expenses',stock:'inventory'}[kind];
          if(tab && this.studioMode==='搜尋' && this.studioQuery.trim()){
            this.flowBack={tab,label:'返回搜尋結果',query:this.studioQuery,index:this.studioIndex,page:this.searchPage,
              y:this.$refs.studioDialog.querySelector('.studio-list')?.scrollTop||0};
          }
        },
        returnFlow(){
          const b=this.flowBack;
          if(!b)return;
          this.flowBack=b.parent || null;
          if(b.home){
            if(b.tab==='orders'){
              this.clearOrdersFilters();
              this.locatedOrder=null;
            }
            this.selectedYear=b.year;
            this.selectedMonth=b.month;
            this.activeTab='dashboard';
            this.$nextTick(()=>{
              if(this.activeTab!=='dashboard')return;
              this.trendIndex=b.index;
              this.homeTodayOpen=b.today;
              this.homeReceiptOpen=b.receipt;
              requestAnimationFrame(()=>requestAnimationFrame(()=>{
                if(this.activeTab==='dashboard')window.scrollTo({top:b.y,behavior:'instant'});
              }));
            });
            return;
          }
          if(b.query){
            if(this.expandedCrmCustomerName)this.toggleCrmCustomer(this.expandedCrmCustomerName);
            this.openStudio('搜尋');
            this.searchTerm=this.studioQuery=b.query;
            this.searchPage=b.page;
            this.studioIndex=b.index;
            this.$nextTick(()=>{const list=this.$refs.studioDialog.querySelector('.studio-list');if(list)list.scrollTop=b.y;});
            return;
          }
          if(b.customer){
            this.closeCustomerHistory();
            this.activeTab='crm';
            this.expandedCrmCustomerName=b.customer;
          }else{
            this.activeTab='report';
            this.selectedYear=b.year;
            this.selectedMonth=b.month;
            this.reportViewMode='annual';
            this.reportAnalysisTab='monthly';
          }
          this._flowRestore=b;
        },
        resumeFlow(){
          this._focusList?.();
          this._focusList=null;
          const b=this._flowRestore;
          this._flowRestore=null;
          if(!b)return;
          if(b.reportRow){
            this.$nextTick(()=>requestAnimationFrame(()=>{
              if(!this.annualNavigation || this.reportAnalysisTab!=='monthly')return;
              const row=document.querySelector('.report-monthly-table tr[data-month="'+b.reportRow+'"]');
              if(row)row.scrollIntoView({block:'center',behavior:'instant'});
              else window.scrollTo({top:b.y,behavior:'instant'});
            }));
            return;
          }
          window.scrollTo({top:b.y,behavior:'instant'});
          if(b.customer){
            const card=document.getElementById('crm-card-'+b.customer);
            if(card)card.scrollTop=b.inside;
          }
        },
        studioEnter(e){
          if(e.isComposing || e.keyCode===229 || e.target?.composing)return;
          e.preventDefault();
          if(this.searchWaiting)this.applySearch();
          this.studioPick(this.studioResults[this.studioIndex]);
        }
      }
    };
    const momoApp = createApp({
      mixins: [studioFlow,fixedExpensesUI,{
        data() {
          return { operatingToday:new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'}), locatedExpense:null, heatOpen:false, heatDate:null, trendIndex:null, searchPage:-1, tabOffsets:{}, locatedOrder:null, railSmall:false, studioMode:'', studioQuery:'', studioIndex:0, themeChoice:'system', systemDark:false };
        },
        mounted() {
          this._scheme = window.matchMedia('(prefers-color-scheme: dark)');
          this._dayClock = setInterval(this.refreshOperatingDay,60000);
          window.addEventListener('focus',this.refreshOperatingDay);
          document.addEventListener('visibilitychange',this.refreshOperatingDay);
          this.updateScheme();
          this.$watch('studioDark', dark => document.getElementById('app').classList.toggle('studio-dark',dark), {immediate:true});
          this.$watch('railSmall', small => document.getElementById('app').classList.toggle('rail-small',small));
          this._scheme.addEventListener?.('change', this.updateScheme);
          try { this.themeChoice = localStorage.getItem('momo_ui_theme') || 'system'; } catch {}
          window.addEventListener('keydown',this.studioShortcut);
        },
        beforeUnmount() {
          clearInterval(this._dayClock);
          window.removeEventListener('focus',this.refreshOperatingDay);clearTimeout(this._undoTimer);
          document.removeEventListener('visibilitychange',this.refreshOperatingDay);
          window.removeEventListener('keydown',this.studioShortcut);
          this._scheme?.removeEventListener?.('change',this.updateScheme);
        },
        watch: {
          reportLocation(next,old){this.resumeReport(next,old);},
          selectedMonth() { this.trendIndex=null; this.releaseExpenseMatch(); },
          selectedYear() { this.trendIndex=null; this.heatDate=null; this.releaseExpenseMatch(); },
          showAuthSheet(value) { if (value) this.$refs.studioDialog?.close(); }
        },
        computed: {
          studioDark() { return this.themeChoice === 'system' ? this.systemDark : this.themeChoice === 'dark'; },
          homeTodayIndex(){
            if(!this.operatingToday.startsWith(this.cloudOrdersPeriod))return -1;
            return Number(this.selectedMonth==='All'?this.operatingToday.slice(5,7):this.operatingToday.slice(8))-1;
          },
          homeLastIndex(){
            return this.homeTodayIndex>=0?this.homeTodayIndex:this.homeMonthSummary.trend.length-1;
          },
          trendPoint() {
            if (!this.homeMonthSummary) return null;
            const bars = this.homeMonthSummary.trend;
            return bars[this.trendIndex] || bars.slice(0,this.homeLastIndex+1).reverse().find(b=>b.amount||b.count) || bars[0];
          },
          studioResults() {
            const rows = this.searchMatches;
            if (this.searchPage>=0) return rows.slice(this.searchPage*30,this.searchPage*30+30);
            const counts = new Map();
            return rows.filter(r=>{
              counts.set(r.kind,(counts.get(r.kind)||0)+1);
              return counts.get(r.kind)<=10;
            });
          },
          searchMatches(){
            const q=this.searchTerm.trim().toLowerCase();
            return this.searchIndex.filter(row=>q?row.key.includes(q):this.studioMode!=='搜尋'||row.kind==='page');
          },
          hasSearchTerm(){return !!this.searchTerm.trim();},
          searchIndex() {
            if (!this.studioMode) return [];

            const rows = [];
            const collect = (kind, group, items, title, extra = () => '') => {
              for (const item of items) {
                const label = title(item);
                const ids = kind==='order' ? [item.orderId,item.id].join(' ') : '';
                const financial = kind==='order' || kind==='expense';
                const raw = financial ? [item.date,item.amount].join(' ') : extra(item);
                const key=[label,raw,ids].join(' ').toLowerCase();
                rows.push({key,kind,group,item,label,detail:financial ? item.date : raw,financial});
              }
            };
            if (this.studioMode === '儲值') {
              collect('topup','顧客',this.crmList,c=>c.name);
            } else if (this.studioMode === '快速新增') {
              const actions = ['業績','支出','儲值','庫存'];
              collect('add','新增',actions,s=>s);
            } else {
              collect('page','頁面',this.navTabs,t=>t.label);
              if(this.hasSearchTerm){
                collect('customer','顧客',this.crmList,c=>c.name);
                collect('order','業績',this.accountingOrders,o=>[o.customerName,o.serviceName].join(' '));
                collect('expense','支出',this.salaryProjection.rows,e=>[e.category,e.notes].join(' '),e=>e.date);
                collect('stock','庫存',this.inventory,i=>i.name,i=>i.notes || '');
              }
            }
            return rows;
          },
          revenueCalendar() {
            const year = Number(this.selectedYear);
            const totals = new Map(this.operatingRows.map(r=>[r.date,r.serviceRevenue]));
            const months = [];
            const values = [];
            for(let month=0;month<12;month++) {
              const first = new Date(Date.UTC(year,month,1));
              const cells = [];
              for(let d=1;d<=new Date(Date.UTC(year,month+1,0)).getUTCDate();d++) {
                const date = new Date(Date.UTC(year,month,d)).toISOString().slice(0,10);
                const amount = totals.get(date) || 0;
                const pending = date>this.operatingToday || (date===this.operatingToday && !amount);
                const text = pending ? (date===this.operatingToday?'今日尚無營收':'未到') :
                  amount ? 'NT$ '+this.formatNumber(amount) : '休假';
                cells.push({date,d,amount,pending,text});
                if (!pending && amount>0) values.push(amount);
              }
              months.push({number:month+1,offset:(first.getUTCDay()+6)%7,cells});
            }
            const peak = Math.max(1,...values);
            for(const m of months) for(const cell of m.cells) {
              cell.level=cell.pending?'pending':cell.amount<0?'loss':Math.ceil(4*cell.amount/peak);
            }
            return months;
          },
          operatingRows() {
            // Group once rather than scanning the entire ledger for each date.
            const grouped = new Map();
            const earliest = String(Number(this.selectedYear)-1)+'-11';
            for (const o of this.accountingOrders) {
              if (!o.date || o.date<earliest || o.date>this.operatingToday || o.date.slice(0,4)>this.selectedYear ||
                  !this.isOrderActive(o) || !o.customerName || this.isBlockedSlot(o.customerName)) continue;
              if (!grouped.has(o.date)) grouped.set(o.date,[]);
              grouped.get(o.date).push(o);
            }
            const rows = [];
            for (const [date, orders] of grouped) {
              if (!this.closeoutRecords?.[date]) rows.push({date,...MomoCore.calculateCloseoutTotals(orders,[])});
            }
            for (const date of Object.keys(this.closeoutRecords || {})) {
              if (date>=earliest && date<=this.operatingToday && date.slice(0,4)<=this.selectedYear)
                rows.push(this.getSettlementCloseoutForDate(date,this.reportDayIndex));
            }
            return rows;
          },
          operatingYear() {
            return Array.from({length:12},(_,i)=>this.operatingMonth(i+1))
              .filter(m=>m.month<=this.operatingToday.slice(0,7));
          },
          homeOperating() {
            return this.combineOperating(this.selectedMonth==='All' ? this.operatingYear : [this.operatingMonth(+this.selectedMonth)]);
          },
          operatingReport() {
            const month = +this.reportSettlementMonth;
            const current = this.operatingMonth(month);
            const limit = current.month===this.operatingToday.slice(0,7) ? +this.operatingToday.slice(8) : 31;
            const previous = this.operatingMonth(month-1,limit);
            const recent = [this.operatingMonth(month-2),this.operatingMonth(month-1),current];
            const weekdays = Array.from('一二三四五六日',(label,i)=>{
              const days = recent.reduce((n,m)=>n+m.weekdays[i].days,0);
              const revenue = recent.reduce((n,m)=>n+m.weekdays[i].revenue,0);
              return {label,days,average:days ? Math.round(revenue/days) : null};
            });
            return {current,previous,weekdays,from:recent[0].month,peak:Math.max(1,...weekdays.map(w=>w.average || 0))};
          },
          calendarReceipt(){
            const r=this.syncReport;
            if(!r?.syncedAt) return '行事曆尚無同步紀錄';
            const period=r.period ? r.period+' 行事曆' : '行事曆';
            const amounts=Number.isFinite(r.addedAmount) && r.merged ? ' · NT$ '+this.formatNumber(r.addedAmount) : '';
            return period+' · '+this.formatDateTime(r.syncedAt)+' 讀取 · 新增 '+(r.merged||0)+' 筆'+amounts+
              (r.updated?' · 更新 '+r.updated+' 筆':'')+(r.cancelled?' · 取消 '+r.cancelled+' 筆':'')+
              (r.cloudAppendUnavailable?' · 未寫入':r.deviceSaved?' · 已存本機':'');
          },
          studioComparison() {
            const prefix = this.selectedYear + '-' + this.selectedMonth;
            const today = this.operatingToday;
            if (this.selectedMonth === 'All' || prefix > today.slice(0,7)) return null;
            const prev = new Date(+this.selectedYear,+this.selectedMonth-2,1).toLocaleDateString('sv-SE').slice(0,7);
            const cutoff = prefix === today.slice(0,7) ? today.slice(8) : '31';
            const values = month => {
              const orders = this.ordersForSettlementPeriod(month).filter(o=>o.date.slice(8)<=cutoff);
              const days = this.settlementRowsForPeriod(month,orders,this.expensesForSettlementPeriod(month)).filter(d=>d.date.slice(8)<=cutoff);
              const services = orders.filter(o=>o.paymentMethod!=='儲值進帳' && !this.isCorrectionSlip(o));
              const revenue = days.reduce((s,d)=>s+d.serviceRevenue,0);
              const count = days.reduce((s,d)=>s+d.serviceOrdersCount,0);
              const attendance = this.summarizeSettlementAttendance(services,days);
              const time = this.buildYieldSummary(this.buildServiceYieldRows(services),services);
              return [revenue,attendance.count,count ? Math.round(revenue/count) : null,time.effectiveHours ? time.average : null];
            };
            const a = values(prefix), b = values(prev);
            return { delta:(a[0]<b[0]?'−':'+')+'NT$ '+this.formatNumber(Math.abs(a[0]-b[0])), caption: prefix+' 對比 '+prev+(cutoff==='31'?' · 整月':' · 各月至 '+cutoff+' 日或月底'),
              changes:Object.fromEntries(['revenue','orders','ticket','hourly'].map((key,i)=>[key,
                b[i]>0 && a[i]!=null ? new Intl.NumberFormat('zh-TW',{style:'percent',signDisplay:'exceptZero',maximumFractionDigits:1}).format((a[i]-b[i])/b[i]) : ''
              ])) };
          }
        },
        methods: {
          refreshOperatingDay() {
            const old=this.todayDate;
            this.operatingToday = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});
            const day=this.operatingToday;
            if(day===old) return;
            this.todayDate=day;
            if(!this.newOrderDraftDirty && this.newOrder.date===old) this.newOrder.date=day;
            if(!this.newExpenseDraftDirty && this.newExpense.date===old) this.newExpense.date=day;
            if(!this.showCloseoutSheet && this.closeoutDate===old) this.closeoutDate=day;
            if(this.salaryPeriod===old.slice(0,7) && !this.hasUnsavedAppWork && !this.showMobileAddOrderForm && !this.showExpenseForm)
              [this.selectedYear,this.selectedMonth]=day.split('-');
          },
          operatingMonth(number,limit=31) {
            const month = new Date(Date.UTC(+this.selectedYear,number-1,1)).toISOString().slice(0,7);
            const stats = MomoCore.operatingDays(this.operatingRows,month,this.operatingToday,limit);
            return {...stats,month,...this.combineOperating([stats])};
          },
          combineOperating(months) {
            const sum = key=>months.reduce((n,m)=>n+m[key],0);
            const open = sum('open');
            return {open,rest:sum('rest'),adjustments:sum('adjustments'),
              average:open ? 'NT$ '+this.formatNumber(Math.round(sum('revenue')/open)) : '—',
              visits:open ? (sum('services')/open).toFixed(1)+' 筆' : '—'};
          },
          updateScheme() { this.systemDark = this._scheme.matches; },
          cycleTheme() {
            this.themeChoice = ({system:'light',light:'dark',dark:'system'})[this.themeChoice] || 'system';
            try { localStorage.setItem('momo_ui_theme',this.themeChoice); } catch {}
          },
          studioShortcut(e) {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='k') {
              e.preventDefault();
              this.openStudio('搜尋');
            }
          },
          changeSearchPage(page) {
            this.searchPage=page;
            this.studioIndex=0;
            this.$nextTick(()=>{
              const list=this.$refs.studioDialog?.querySelector('.studio-list');
              if(list) list.scrollTop=0;
              if(page>=0&&this.desktopListLayout&&this.$refs.studioDialog?.open){
                this.$refs.studioInput?.focus({preventScroll:true});
              }
            });
          },
          releaseExpenseMatch() {
            if (!this.locatedExpense || this.expenseMatch) return;
            if (this.expenseSearchQuery===this.locatedExpense.label) this.expenseSearchQuery='';
            this.locatedExpense=null;
          },
          pickTrend(event) {
            const el = event.currentTarget;
            if (event.type==='pointerdown') {
              if (!event.isPrimary || event.button!==0) return;
              el.setPointerCapture(event.pointerId);
              // Equal-width bars: measure the two endpoints once per drag.
              const bars=el.querySelectorAll('i');
              if(!bars.length)return;
              const first=bars[0].getBoundingClientRect();
              const last=bars[bars.length-1].getBoundingClientRect();
              this._trendAxis={start:first.left+first.width/2,end:last.left+last.width/2,max:bars.length-1};
            } else if (!el.hasPointerCapture(event.pointerId)) {
              if(event.pointerType!=='mouse'||event.buttons)return;
              const box=el.getBoundingClientRect();
              this.trendIndex=Math.max(0,Math.min(this.homeLastIndex,Math.floor((event.clientX-box.left)/box.width*this.homeMonthSummary.trend.length)));
              return;
            }
            if(!this._trendAxis)return;
            const {start,end,max}=this._trendAxis;
            const index=Math.round((event.clientX-start)*max/(end-start||1));
            this.trendIndex=Math.max(0,Math.min(max,this.homeLastIndex,index));
          },
          openStudio(mode) {
            if (!this.localQaRoute && (this.authLoading || this.showAuthSheet || (this.authConfig.required && !this.authUser))) return;
            if (this.cloudConflict || document.querySelector('.momo-dialog-overlay:not([style*="display: none"])')) return;
            this.studioMode = mode;
            this.searchTerm=this.studioQuery = '';
            this.studioIndex = 0;
            this.searchPage=-1;
            this.$refs.studioDialog.showModal();
            this.$nextTick(()=>{
              if (this.$refs.studioInput) this.$refs.studioInput.focus();
              else this.$refs.studioDialog.querySelector('.studio-line button')?.focus({preventScroll:true});
            });
          },
          studioMove(n,e) {
            if(e?.isComposing||e?.keyCode===229||e?.target?.composing)return;
            e?.preventDefault();
            if(this.searchWaiting)this.applySearch();
            this.studioIndex = Math.max(0,Math.min(this.studioResults.length-1,this.studioIndex+n));
            this.$refs.studioDialog.querySelector('[data-selected="true"]')?.blur();
            this.$nextTick(()=>this.$refs.studioDialog.querySelector('[data-selected="true"]')?.scrollIntoView({block:'nearest'}));
          },
          pickEntryDay(draft) {
            const [y,m]=this.entryMonth.split('-').map(Number);
            draft.date=this.entryMonth+'-'+String(Math.min(+this.operatingToday.slice(8),new Date(y,m,0).getDate())).padStart(2,'0');
            if(draft===this.newExpense) this.touchExpenseField('date');
          },
          openPeriodPicker(){
            this.pickerYear=Number(this.selectedYear);
            this.$nextTick(()=>this.$refs.periodPicker?.showModal());
          },
          choosePeriod(month){
            if(month==='today'){
              this.pickerYear=Number(this.operatingToday.slice(0,4));
              month=this.operatingToday.slice(5,7);
            }
            if(month==='All' && this.selectedMonth!=='All') this.lastMonthlySelection=this.selectedMonth;
            if(this.selectedYear!==String(this.pickerYear)||this.selectedMonth!==month)this.startPeriodList();
            this.selectedYear=String(this.pickerYear);
            this.selectedMonth=month;
            if(this.activeTab==='report' && this.reportViewMode!=='yield')
              this.setReportViewMode(month==='All'?'annual':'monthly');
            this.$refs.periodPicker.close();
          },
          visitTab(tab) {
            if(tab==='dashboard' && this.flowBack?.home)return this.returnFlow();
            this.tabOffsets[this.activeTab] = window.scrollY;
            if (tab===this.activeTab) return this.scrollToTopForNavigation();
            this._returnTab = tab;
            this.activeTab = tab;
          },
          restoreListOffset() {
            if (this.activeTab==='expenses' && this.expenseMatch && !this._returnTab)
              document.querySelector('[data-expense-match="true"]')?.scrollIntoView({block:'center'});
            if (this._returnTab===this.activeTab) window.scrollTo({top:this.tabOffsets[this.activeTab] || 0,behavior:'instant'});
            this._returnTab=null;
            const reveal=this._reviewAfterEnter;
            this._reviewAfterEnter=null;
            reveal?.();
            this.resumeFlow();
          },
          studioPick(row) {
            if (!row) return;
            const {kind,item} = row;
            this.rememberSearch(kind);
            if (item==='儲值') return this.openStudio('儲值');
            this.$refs.studioDialog.close();
            if (kind==='customer') return this.goToCustomerCRM(item.id);
            if (kind==='page') this.activeTab=item.id;
            if (kind==='topup' || kind==='add') {
              if (item==='支出') {
                this.activeTab='expenses';
                if (this.newExpenseDraftDirty) this.showExpenseForm=true;
                else this.openExpenseFormForToday();
              }
              else if (item==='庫存') { this.activeTab='inventory'; this.showInventoryForm=true; }
              else if (kind==='topup' && !this.newOrderDraftDirty) this.startPrepaidForCustomer(item);
              else {
                this.activeTab='orders';
                this.openOrdersAddForm();
                if (this.newOrderDraftDirty) this.showToast('請先完成目前的業績草稿','info');
              }
            }
            if (kind==='expense' || kind==='order') {
              [this.selectedYear,this.selectedMonth]=item.date.split('-');
              if (kind==='expense') {
                this.activeTab='expenses';
                this.locatedExpense={id:item.id,label:item.date+' · '+(item.notes || item.category)};
                this.expenseFilterCategory='All';
                this.expenseSearchQuery=this.locatedExpense.label;
                this.expenseToolsPanel='';
                this.collapsedExpenseDates={...this.collapsedExpenseDates,[item.date]:false};
                this.$nextTick(()=>requestAnimationFrame(()=>{
                  document.querySelector('[data-expense-match="true"]')?.scrollIntoView({block:'center'});
                }));
              } else {
                this.activeTab='orders';
                this.ordersCustomerHistoryId=null;
                this.clearOrdersFilters();
                this.locatedOrder={period:this.cloudOrdersPeriod,id:item.id,label:[item.customerName,item.serviceName,item.date].filter(Boolean).join(' · ')};
                this.ordersSearchQuery=this.locatedOrder.label;
                this.collapsedOrderDates={};
              }
            }
            if (kind==='stock') {
              this.activeTab='inventory';
              this.inventoryFilterMode='all';
              this.inventorySearchQuery=item.name;
            }
            this.scrollToTopForNavigation();
          }
        }
      }],
      data() {
        // Init filters
        const todayStr = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});
        const [curYear, curMonth] = todayStr.split('-');
        const isIOSDevice = /iphone|ipad|ipod/i.test(navigator.userAgent);

        return {
          activeTab: 'dashboard',
          homeTodayOpen:false,homeReceiptOpen:false,
          navTabs: [
            { id: 'dashboard', label: '總覽' },
            { id: 'orders', label: '業績' },
            { id: 'expenses', label: '支出' },
            { id: 'inventory', label: '庫存' },
            { id: 'crm', label: '顧客' },
            { id: 'report', label: '報表' },
            { id: 'safety', label: '安全' }
          ],
          mobilePrimaryTabs: [
            { id: 'dashboard', label: '總覽' },
            { id: 'orders', label: '業績' },
            { id: 'expenses', label: '支出' }
          ],
          mobileMoreTabs: [
            { id: 'inventory', label: '庫存管理', description: '補貨與安全庫存' },
            { id: 'crm', label: '顧客 CRM', description: '顧客紀錄與配方' },
            { id: 'report', label: '報表', description: '月結與營運分析' },
            { id: 'safety', label: '資料安全', description: '上傳、備份與還原' }
          ],
          showMobileMorePages: false,
          orders: [],
          expenses: [],
          rowDeletionQueue: safeParse(localStorage.getItem(ROW_DELETE_QUEUE_KEY), []),
          rowDeletionReceipts: markRaw(new Map()),
          rowDeletionSyncing: false,
          manualCloudMode: true,
          manualUpload: null,
          manualUploadReceipt: null,
          pendingCloseoutUnlocks: safeParse(localStorage.getItem('momo_pending_closeout_unlocks'), []) || [],
          rowDeletionTimer: null,
          rowDeletionError: '',
          inventory: [],
          customers: [],
          prepaidLedger: [],
          dataSchemaVersion: 4,
          todayDate: todayStr,
          crmNotes: {},

          selectedYear: curYear,
          selectedMonth: curMonth,
          lastMonthlySelection: curMonth,

          showDataTools: false,
          showMobileTools: false,
          syncing: false,
          headerSyncFeedback: 'idle',
          headerSyncFeedbackTimer: null,
          calendarPickerYear: '',
          pickerYear: 0,
          apiBaseUrl: '',
          authLoading: true,
          authConfig: {
            configured: false,
            required: false,
            supabaseUrl: '',
            publishableKey: ''
          },
          authSession: safeParse(localStorage.getItem('momo_auth_session'), null),
          authUser: null,
          authError: '',
          showAuthSheet: false,
          localQaRoute: '',
          cloudReady: false,
          cloudMigrationNeeded: false,
          cloudReceiveReview: null,
          showLocalOrdersDuringReview: true,
          cloudOrdersVisibleLimit: 40,
          cloudOrdersRefreshing: false,
          deviceRecoveryBusy: false,
          deviceRecoveryError: '',
          cloudStatus: 'idle',
          cloudMessage: '尚未連接雲端資料',
          cloudLastSync: localStorage.getItem('momo_cloud_last_sync') || null,
          cloudRestorePending: safeParse(localStorage.getItem('momo_cloud_restore_pending'), null),
          cloudSyncTimer: null,
          cloudUploadRetryTimer: null,
          cloudUploadRetryCount: 0,
          cloudSyncInFlight: false,
          cloudSyncPending: false,
          cloudApplying: false,
          cloudBaseline: markRaw({}),
          cloudPendingWrite: safeParse(localStorage.getItem('momo_cloud_pending_write'), null),
          cloudConflict: null,
          cloudTopupChannelSupported: true,
          cloudCloseoutBreakdownSupported: true,
          cloudCloseoutCountSupported: true,
          cloudCloseoutCashFlowSupported: true,
          cloudExpensePaymentSupported: true,
          cloudActualTimeSupported: true,
          cloudCorrectionSlipSupported: true,
          cloudVersionPollTimer: null,
          cloudVersionChecking: false,
          cloudMarkerCheckpoint: null,
          cloudMarkerProbeLater: null,
          cloudPullFailures: 0,
          cloudPullIssue: '',
          authForm: {
            email: '',
            password: ''
          },
          lastSyncTime: localStorage.getItem('momo_last_sync_time') || null,
          syncReport: null,
          syncError: safeParse(localStorage.getItem('momo_sync_error'), null),
          showSyncIssueModal: false,
          syncIssueFilter: 'all',
          calendarAutoSyncState: safeParse(localStorage.getItem('momo_calendar_auto_sync_state'), {}),
          calendarSyncConfigured: null,
          calendarAutoSyncTimer: null,
          calendarSyncRetryTimer: null,
          calendarSyncRetryAt: null,
          calendarSyncFallbackActive: false,
          calendarAutoSyncStatus: 'idle',
          calendarAutoSyncMessage: '',
          backupStatus: 'idle',
          automaticCloudBackup: localStorage.getItem(AUTO_BACKUP_SETTING) !== 'off',
          backupWaitUntil: null,
          cloudBackupWork: null,
          cloudBackupTimer: null,
          cloudBackupsNextId: null,
          cloudBackupActive: false,
          lastBackupAt: localStorage.getItem('momo_last_backup_at') || null,
          lastCloudBackupAt: localStorage.getItem('momo_last_cloud_backup_at') || null,
          backupSnapshots: markRaw([]),
          localSnapshotBusy: false,
          localSnapshotIssue: '',
          cloudBackups: safeParse(localStorage.getItem('momo_cloud_backups'), []),
          cloudBackupStatus: 'idle',
          cloudBackupError: '',
          cloudBackupsLoadedAt: localStorage.getItem('momo_cloud_backups_loaded_at') || null,
          cloudBackupRestoringId: null,
          showCloudRestoreModal: false,
          cloudRestoreDraft: null,
          cloudRestoreConfirmText: '',
          cloudRestorePreviewLoading: false,
          storageRecoveryBlocked: null,
          storageRecoveryNotice: safeParse(localStorage.getItem('momo_storage_recovery_notice'), null),
          integrityReport: safeParse(localStorage.getItem('momo_integrity_report'), null),
          safetyReport: safeParse(localStorage.getItem('momo_safety_report'), null),
          safetyChecking: false,
          safetyMaintenanceSection: '',
          safetyMaintenanceView: 'backup',
          safetyShowAllIssues: false,
          dataCorrectionFilter: 'all',
          dataCorrectionShowAll: false,
          correctionReviews: safeParse(localStorage.getItem('momohair.review-marks.v1'), {}) || {},
          dataCorrectionScanning: false,
          safetyShowAllCloudBackups: false,
          safetyLocalSnapshotLimit: 5,
          pendingActionStartDate: '2026-07-01',
          operationLogs: safeParse(localStorage.getItem('momo_operation_logs'), []),
          runtimeDiagnostics: [],
          localDiagnosticUsage: { calendar: {}, runtime: {} },
          runtimeDiagnosticsExpanded: false,
          runtimeHealthSample: null,
          runtimeMonitorStartedAt: null,
          runtimeMonitorTimer: null,
          runtimeMonitorExpectedAt: 0,
          runtimeMonitorTick: 0,
          runtimeLongTaskObserver: null,
          runtimeLongTaskStats: null,
          runtimeLastAnomalyAt: {},
          runtimeErrorHandler: null,
          runtimeRejectionHandler: null,
          runtimeVisibilityHandler: null,
          runtimePageHideHandler: null,
          runtimePageShowHandler: null,
          runtimeMemoryPressureHandler: null,
          runtimeSessionId: '',
          runtimeSessionState: null,
          showOperationLogModal: false,
          closeoutRecords: {},
          closeoutDate: todayStr,
          closeoutOpeningCash: 0,
          closeoutCashCount: null,
          closeoutNote: '',
          editSnapshots: {},
          orderEditDrafts: {},
          expenseEditDrafts: {},
          inventoryEditDrafts: {},
          crmEditDrafts: {},
          crmFormulas: {},
          online: navigator.onLine,
          desktopListLayout: desktopListMedia.matches,
          isIOSDevice,
          iosPerfMode: isIOSDevice,
          isStandalone: window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true,
          showIosGuide: false,
          hoveredPoint: null,
          hoveredReportBar: null,
          hideEmptyMonths: false,
          reportBreakdownTab: 'income',
          reportViewMode: 'monthly',
          curveIndex:0, openServices:new Set(), showMissingTimes:false, yieldLimit:25,
          reportFolded:false, heatQuarter:1, reportHeaderHeight:64,
          reportAnalysisTab: 'trend',
          reportShowPrepaidDetails: false,
          showYieldOptions: false,
          reportYieldSort: 'yield_desc',
          reportYieldMinCount: 1,
          appVersion: APP_VERSION,
          updateAvailable: false,
          pendingServiceWorker: null,
          pwaRegistration: null,
          pwaRefreshing: false,
          pwaUpdateApplying: false,
          pwaUpdateDeferred: false,
          pwaCheckingUpdate: false,
          pwaClearingCache: false,
          pwaCacheNames: [],
          pwaLastCheckedAt: null,
          pwaAutoCheckTimer: null,
          pwaAutoCheckInterval: null,
          startupSystemCheckTimer: null,
          startupSystemCheckIdleHandle: null,
          pwaStatus: '初始化中',
          showMobileAddOrderForm: false,
          expandedOrderId: null,
          collapsedOrderDates: {},
          showExpenseForm: false,
          expandedExpenseId: null,
          collapsedExpenseDates: {},
          expenseSearchQuery: '',
          expenseFilterCategory: 'All',
          expenseToolsPanel: '',
          showInventoryForm: false,
          inventorySearchQuery: '',
          inventoryFilterMode: 'all',
          expandedInventoryId: null,
          showCloseoutSheet: false,
          mobileDashboardSubTab: 'payment',
          formActionBusy: {
            order: false,
            expense: false,
            inventory: false,
            closeout: false,
            serviceConfig: false
          },

          // Service Pricing Dict Configuration Modal
          showServiceConfigModal: false,
          servicesConfig: [],
          tempServicesConfig: [],
          serviceConfigSearchQuery: '',
          crmNotesTimer: null,

          // Toast state
          toast: {
            show: false,
            message: '',
            type: 'success'
          },

          // 自訂確認 Modal（取代瀏覽器原生 confirm()）
          confirmModal: {
            show: false,
            title: '確認操作',
            subtitle: '請確認內容後再繼續',
            message: '',
            tone: 'warning',
            confirmLabel: '確認',
            cancelLabel: '取消',
            loadingLabel: '處理中…',
            error: '',
            busy: false,
            onConfirm: null
          },

          // Form fields
          manualPrice:false, expenseLink:'', stockUndo:null, costsExpanded:false,
          newOrder: {
            date: todayStr,
            customerId: '',
            customerName: '',
            gender: '女',
            serviceName: '',
            amount: null,
            paymentMethod: '現金',
            cashAmount: null,
            topupChannel: '現金'
          },
          continueAddingOrders: false,
          expensePresetDefaults: {category:'材料費',amount:null,notes:''},
          newExpense: {
            date: todayStr,
            category: '材料費',
            amount: null,
            paymentMethod: '現金',
            notes: ''
          },
          newInventory: {
            name: '',
            stock: null,
            minStock: 3,
            notes: ''
          },

          crmSearchQuery: '',
          crmPane: 'overview',
          crmMergeOpen: false,
          crmBasicOpen: false,
          crmFilterMode: 'all',
          crmSortMode: 'lastDate',
          crmViewMode: 'customers',
          crmShowInsights: false,
          crmShowMoreFilters: false,
          crmVisibleLimit: 40,
          expandedCrmCustomerName: null,
          crmProfileByTitleGroup: {},
          mergeTargetByCustomer: {},
          prepaidLedgerSearchQuery: '',
          crmLedgerLimit: 30,
          prepaidLedgerFilter: 'all',
          ordersSearchQuery: '',
          ordersCustomerHistoryId: null,
          ordersShowFilters: false,
          ordersVisibleDayCount: ORDERS_PAGE_DAY_BATCH,
          ordersFilterCategory: 'All',  // D: 類別篩選
          ordersFilterPayment:  'All',  // D: 付款方式篩選

          // Constants
          paymentMethods: ['現金', '轉帳', '儲值扣款', '現金＋儲值扣款', '儲值進帳'],
          expenseCategories: ['材料費', '房租', '水電費', '行銷費', '薪資', '其他'],
          expenseQuickPresets: [
            { label: '材料進貨', category: '材料費', amount: null, notes: '材料進貨', hint: '金額每次不同', reuseLastAmount: false },
            { label: '房租', category: '房租', amount: null, notes: '房租', hint: '固定支出', reuseLastAmount: true },
            { label: '水電瓦斯', category: '水電費', amount: null, notes: '水電費', hint: '可沿用上次', reuseLastAmount: true },
            { label: '廣告投放', category: '行銷費', amount: null, notes: '廣告投放', hint: '行銷費', reuseLastAmount: true },
            { label: '網路電話', category: '其他', amount: null, notes: '網路電話費', hint: '固定雜支', reuseLastAmount: true },
            { label: '清潔用品', category: '其他', amount: null, notes: '清潔用品', hint: '日常採買', reuseLastAmount: false },
            { label: '臨時雜支', category: '其他', amount: null, notes: '臨時支出', hint: '手動補充', reuseLastAmount: false }
          ],
          crmTagPresets: ['VIP', '固定染髮', '固定燙髮', '儲值客', '頭皮敏感', '怕推銷', '喜歡安靜', '久未回流'],
          formulaFields: [
            { key: 'color', label: '染髮配方 / 色號', placeholder: '例：8N + 8A，1:1' },
            { key: 'perm', label: '燙髮藥水 / 軟化', placeholder: '例：品牌、藥水、軟化時間' },
            { key: 'hair', label: '髮況 / 頭皮狀態', placeholder: '例：細軟、漂後、敏感' },
            { key: 'preference', label: '造型與服務偏好', placeholder: '例：自然、怕太短、溫水' },
            { key: 'caution', label: '過敏與注意事項', placeholder: '例：染劑過敏、避開頭皮' }
          ]
        };
      },
      computed: {
        // Daily rotating greeting based on day of month
        dailyGreeting() {
          const day = new Date().getDate(); // 1~31
          return dailyGreetings[(day - 1) % dailyGreetings.length];
        },
        backupSummaryText() {
          if (this.backupStatus === 'deferred' && this.backupWaitUntil) return `今日已有自動備份 · 下次 ${this.formatDateTime(this.backupWaitUntil)}`;
          if (this.backupStatus === 'saving') return '雲端備份中';
          if (this.backupStatus === 'queued') return '雲端備份排程中';
          if (this.backupStatus === 'retrying') return '雲端備份將自動重試';
          if (this.backupStatus === 'error') return '雲端備份失敗';
          if (this.lastCloudBackupAt) return `最近雲端備份 ${this.formatBackupTime(this.lastCloudBackupAt)}`;
          if (!this.lastBackupAt) return '尚無正式備份';
          return `最近備份 ${this.formatBackupTime(this.lastBackupAt)}`;
        },
        backupReminder() {
          const lastBackup = this.lastCloudBackupAt || this.lastBackupAt;
          const cloudMode = Boolean(this.cloudReady && this.authUser);
          const due = this.backupStatus === 'error';
          return {
            due,
            tone: due ? 'error' : 'ok',
            title: due ? '備份多次未完成' : this.backupSummaryText,
            message: due ? '備份不會重送帳目，可到資料安全單獨重試。'
              : lastBackup ? `最近備份 · ${this.formatDateTime(lastBackup)}` : '尚未建立備份，可隨時下載 JSON。',
            actionLabel: cloudMode ? '立即雲端備份' : '下載 JSON 備份'
          };
        },
        integritySummaryText() {
          if (!this.integrityReport) return '尚未檢查完整性';
          if (this.integrityReport.status === 'ok') return '資料完整';
          return `${this.integrityReport.errorCount || 0} 錯誤、${this.integrityReport.warningCount || 0} 提醒`;
        },
        pwaStatusText() {
          if (!('serviceWorker' in navigator)) return '不支援';
          if (this.updateAvailable) return '有新版待套用';
          if (this.pwaCheckingUpdate) return '檢查中';
          return this.pwaStatus || (this.pwaRegistration ? '已啟用' : '準備中');
        },
        pwaCacheCountText() {
          if (!('caches' in window)) return '不支援';
          const count = Array.isArray(this.pwaCacheNames) ? this.pwaCacheNames.length : 0;
          return count ? `${count} 組` : '尚無快取';
        },
        pwaLastCheckedText() {
          if (!this.pwaLastCheckedAt) return '尚未自動檢查更新';
          return `最後檢查 ${this.formatDateTime(this.pwaLastCheckedAt)}`;
        },
        calendarSyncCaption() {
          if (this.syncing && this.calendarAutoSyncStatus === 'syncing') return `正在抓取 ${this.calendarAutoSyncState.period} 行事曆…`;
          if (this.syncing) return '同步中…';
          if (this.calendarAutoSyncMessage) return this.calendarAutoSyncMessage;
          if (this.lastSyncTime) return `最後同步：${this.lastSyncTime}`;
          return '尚未同步行事曆';
        },
        headerSyncState() {
          if (!this.online) return 'offline';
          if (this.syncing) return 'syncing';
          if (this.headerSyncFeedback === 'success' || this.headerSyncFeedback === 'read') return 'success';
          if (this.calendarSyncProblem) return 'error';
          return 'idle';
        },
        calendarSyncProblem() {
          return this.syncError && !this.syncing && !(this.syncError.retrying && this.calendarSyncRetryTimer)
            ? this.syncError : null;
        },
        headerSyncLabel() {
          return {
            offline: '離線',
            syncing: '抓取中',
            success: this.headerSyncFeedback === 'read' ? '已讀取' : '已存本機',
            error: '抓取失敗',
            idle: '抓行事曆'
          }[this.headerSyncState] || '抓行事曆';
        },
        headerSyncTitle() {
          if (this.headerSyncState === 'offline') return '目前離線，恢復網路後即可同步行事曆';
          if (this.headerSyncState === 'error') {
            const detail = this.syncError?.message ? `：${this.syncError.message}` : '';
            return `${this.syncError?.title || '行事曆同步失敗'}${detail}`;
          }
          return this.calendarSyncCaption || '同步行事曆';
        },
        syncIssueItems() {
          const issues = Array.isArray(this.syncReport?.issues)
            ? this.syncReport.issues.filter(issue => issue.type !== 'missing_description') : [];
          const diagnostics = this.syncReport?.diagnostics || {};
          const syncedAt = this.syncReport?.syncedAt || '';
          const addDiagnosticIssue = (key, type, message, severity = 'warning') => {
            const count = Number(diagnostics[key]) || 0;
            if (count <= 0) return;
            issues.push({
              id: `diagnostic-${key}-${syncedAt}`,
              type,
              severity,
              message: `${message}：${count} 筆`,
              count,
              at: syncedAt
            });
          };
          addDiagnosticIssue('missing_order_id', 'missing_order_id', '行事曆描述缺少 Order ID，已用 Event ID 去重');
          if (!issues.some(issue => issue.type === 'duplicate_order_id')) {
            addDiagnosticIssue('duplicates', 'duplicate_event', '同步期間偵測到重複事件並略過');
          }
          if (this.backupStatus === 'error') {
            issues.push({
              id: `sync-backup-error-${this.lastBackupAt || this.lastCloudBackupAt || 'latest'}`,
              type: 'backup_error',
              code: 'backup_error',
              severity: 'error',
              message: '最近一次雲端備份失敗，請重新建立備份。',
              at: new Date().toISOString(),
              source: 'backup'
            });
          }
          (this.cloudBackupHealth.issues || []).forEach(issue => {
            issues.push({
              ...issue,
              id: `sync-${issue.id || issue.type}`,
              source: 'backup'
            });
          });
          return issues;
        },
        filteredSyncIssueItems() {
          const filter = this.syncIssueFilter || 'all';
          if (filter === 'all') return this.syncIssueItems;
          if (filter === 'pricing') return this.syncIssueItems.filter(issue => issue.type === 'unmatched_service_config');
          if (filter === 'money') return this.syncIssueItems.filter(issue => ['zero_amount', 'invalid_mixed_payment', 'invalid_payment'].includes(issue.type));
          if (filter === 'locked') return this.syncIssueItems.filter(issue => ['date_locked', 'cancelled_locked'].includes(issue.type));
          if (filter === 'backup') return this.syncIssueItems.filter(issue => this.isBackupIssueType(issue.type));
          return this.syncIssueItems.filter(issue => issue.type === filter);
        },
        syncIssueSummary() {
          const issues = this.syncIssueItems;
          const diagnostics = this.syncReport?.diagnostics || {};
          const countType = type => issues.filter(issue => issue.type === type).length;
          return {
            total: issues.length,
            errors: issues.filter(issue => issue.severity === 'error').length,
            warnings: issues.filter(issue => issue.severity !== 'error').length,
            pricing: countType('unmatched_service_config'),
            money: issues.filter(issue => ['zero_amount', 'invalid_mixed_payment', 'invalid_payment'].includes(issue.type)).length,
            locked: issues.filter(issue => ['date_locked', 'cancelled_locked'].includes(issue.type)).length,
            backup: issues.filter(issue => this.isBackupIssueType(issue.type)).length,
            missingEventId: countType('missing_event_id'),
            backendMissingDescription: Number(diagnostics.missing_description) || 0,
            backendMissingOrderId: Number(diagnostics.missing_order_id) || 0,
            backendDuplicates: Number(diagnostics.duplicates) || 0,
            backendCancelled: Number(diagnostics.cancelled) || 0
          };
        },
        priceMatchWorkbenchRows() {
          const configured = new Set((this.servicesConfig || [])
            .map(service => this.normalizeSyncServiceKey(service?.name))
            .filter(Boolean));
          const rows = new Map();
          const addRow = (serviceName, payload = {}) => {
            const name = String(serviceName || '').trim();
            const key = this.normalizeSyncServiceKey(name);
            if (!key || configured.has(key)) return;
            const existing = rows.get(key) || {
              key,
              serviceName: name,
              count: 0,
              latestDate: '',
              periods: new Set(),
              customers: new Set(),
              examples: [],
              unmatchedServices: new Set()
            };
            existing.count += Number(payload.count) || 1;
            // 一個服務可能跨好幾個月未定價，不能只用最後一筆的日期。
            const period = String(payload.date || this.syncReport?.period || '').slice(0,7);
            if (period) existing.periods.add(period);
            if (payload.date && payload.date > existing.latestDate) existing.latestDate = payload.date;
            if (payload.customerName) existing.customers.add(payload.customerName);
            if (payload.unmatchedServices) {
              payload.unmatchedServices.forEach(item => existing.unmatchedServices.add(item));
            }
            if (payload.example && existing.examples.length < 3) existing.examples.push(payload.example);
            rows.set(key, existing);
          };

          (this.syncReport?.unmatchedServices || []).forEach(row => {
            addRow(row.serviceName || row.name, {
              count: row.count,
              date: row.latestDate || row.example?.date,
              customerName: row.customerName,
              unmatchedServices: row.unmatchedServices || [],
              example: row.example
            });
          });
          this.syncIssueItems
            .filter(issue => issue.type === 'unmatched_service_config')
            .forEach(issue => addRow(issue.serviceName || issue.message, {
              date: issue.date,
              customerName: issue.customerName,
              unmatchedServices: issue.unmatchedServices || [],
              example: issue
            }));
          (this.orders || [])
            .filter(order => this.isOrderActive(order) && (order.pricingSource === 'unmatched_service_config' || (order.pricingUnmatchedServices || []).length))
            .forEach(order => addRow(order.serviceName, {
              date: order.date,
              customerName: order.customerName,
              unmatchedServices: order.pricingUnmatchedServices || [],
              example: order
            }));

          return Array.from(rows.values())
            .map(row => ({
              ...row,
              periods: Array.from(row.periods),
              customers: Array.from(row.customers).slice(0, 4),
              unmatchedServices: Array.from(row.unmatchedServices).filter(Boolean)
            }))
            .sort((a, b) => b.count - a.count || String(b.latestDate).localeCompare(String(a.latestDate)));
        },
        allDataCorrectionItems() {
          const syncTypes = new Set([
            'zero_amount', 'invalid_mixed_payment', 'invalid_payment', 'unmatched_service_config',
            'ambiguous_customer_name', 'invalid_customer_id', 'unknown_customer_id', 'customer_id_name_mismatch',
            'missing_event_id', 'missing_order_id', 'duplicate_order_id', 'date_locked', 'cancelled_locked'
          ]);
          const syncIssues = (this.syncIssueItems || [])
            .filter(issue => syncTypes.has(issue.type) && !(issue.type === 'duplicate_order_id' && issue.severity === 'warning'))
            .filter(issue => !(issue.type === 'ambiguous_customer_name' && issue.severity === 'warning'))
            .map(issue => ({
              ...issue,
              code: issue.type,
              severity: issue.severity === 'error' ? 'error' : 'warning'
            }));
          return MomoCore.buildDataCorrectionQueue({
            operationalIssues: this.collectOperationalIssues(),
            integrityIssues: this.integrityReport?.issues || [],
            syncIssues,
            pricingRows: this.priceMatchWorkbenchRows.map(row => ({
              ...row,
              code: 'unmatched_service_config',
              affectedCount: row.count,
              message: `${row.serviceName} 尚未加入價目表，共影響 ${row.count} 筆紀錄`,
              payload: row
            }))
          });
        },
        dataCorrectionItems() {
          return this.allDataCorrectionItems.filter(item => !this.isCorrectionReviewed(item));
        },
        reviewedCorrectionItems() {
          return this.allDataCorrectionItems.filter(item => this.isCorrectionReviewed(item));
        },
        dataCorrectionSummary() {
          const rows = this.dataCorrectionItems;
          const categoryCount = category => rows.filter(row => row.category === category).length;
          return {
            total: rows.length,
            errorCount: rows.filter(row => row.severity === 'error').length,
            warningCount: rows.filter(row => row.severity !== 'error').length,
            affectedRecords: rows.reduce((sum, row) => sum + Math.max(1, Number(row.affectedCount) || 1), 0),
            money: categoryCount('money'),
            pricing: categoryCount('pricing'),
            customers: categoryCount('customers'),
            duplicates: categoryCount('duplicates'),
            integrity: categoryCount('integrity')
          };
        },
        dataCorrectionFilters() {
          const summary = this.dataCorrectionSummary;
          return [
            { key: 'all', label: '全部', count: summary.total },
            { key: 'money', label: '金額付款', count: summary.money },
            { key: 'pricing', label: '價目服務', count: summary.pricing },
            { key: 'customers', label: '顧客資料', count: summary.customers },
            { key: 'duplicates', label: '重複紀錄', count: summary.duplicates },
            { key: 'integrity', label: '其他完整性', count: summary.integrity }
          ].filter(item => item.key === 'all' || item.count > 0);
        },
        filteredDataCorrectionItems() {
          if (this.dataCorrectionFilter === 'all') return this.dataCorrectionItems;
          return this.dataCorrectionItems.filter(row => row.category === this.dataCorrectionFilter);
        },
        visibleDataCorrectionItems() {
          return this.filteredDataCorrectionItems.slice(0, this.dataCorrectionShowAll ? 50 : 8);
        },
        localDataCount() {
          return (this.orders?.length || 0)
            + (this.expenses?.length || 0)
            + (this.inventory?.length || 0)
            + (this.customers?.length || 0)
            + (this.prepaidLedger?.length || 0)
            + Object.keys(this.closeoutRecords || {}).length;
        },
        safetySummaryText() {
          if (this.safetyChecking) return '檢查中';
          if (!this.safetyReport) return '尚未自動檢查';
          if (this.safetyReport.status === 'ok') return '資料安全正常';
          return `${this.safetyReport.errorCount || 0} 錯誤、${this.safetyReport.warningCount || 0} 提醒`;
        },
        runtimeDiagnosticRows() {
          return (Array.isArray(this.runtimeDiagnostics) ? this.runtimeDiagnostics : [])
            .filter(row => row?.id && row?.at && row?.message)
            .slice(0, 50);
        },
        visibleRuntimeDiagnosticRows() {
          return this.runtimeDiagnosticRows.slice(0, this.runtimeDiagnosticsExpanded ? 20 : 6);
        },
        runtimeMonitorSummary() {
          const sample = this.runtimeHealthSample || {};
          const recentAnomaly = this.runtimeDiagnosticRows.find(row => {
            if (!['performance', 'memory', 'error'].includes(row.category)) return false;
            const at = Date.parse(row.at || '');
            return Number.isFinite(at) && Date.now() - at <= 30 * 60 * 1000;
          });
          if (sample.severity === 'error') {
            return { value: '記憶體危險', detail: `目前使用 ${sample.percent || 0}% · 已留下診斷紀錄`, tone: 'error' };
          }
          if (sample.severity === 'warning') {
            return { value: '記憶體偏高', detail: `目前使用 ${sample.percent || 0}% · 建議關閉其他分頁`, tone: 'warn' };
          }
          if (recentAnomaly) {
            return {
              value: recentAnomaly.category === 'performance' ? '偵測到卡頓' : recentAnomaly.category === 'memory' ? '記憶體提醒' : '程式錯誤',
              detail: `${this.formatDateTime(recentAnomaly.at)} · ${recentAnomaly.message}`,
              tone: recentAnomaly.tone === 'error' ? 'error' : 'warn'
            };
          }
          if (sample.supported) {
            return { value: '監控正常', detail: `記憶體 ${sample.percent || 0}% · 卡頓與錯誤持續監控中`, tone: 'ok' };
          }
          return { value: '監控中', detail: '此瀏覽器不提供記憶體數值；仍會偵測卡頓、崩潰與同步失敗', tone: 'ok' };
        },
        runtimeStatusSummary() {
          if (this.calendarSyncFallbackActive) {
            return {
              value: this.calendarSyncRetryAt ? '等待自動重試' : '使用本機資料',
              detail: this.calendarAutoSyncMessage || '遠端暫時無法回應，本機資料仍可使用',
              tone: 'warn'
            };
          }
          if (this.syncing) {
            return { value: '同步中', detail: this.calendarAutoSyncMessage || '正在更新行事曆資料', tone: 'info' };
          }
          if (this.calendarSyncProblem || this.pwaStatus === '檢查失敗' || this.pwaStatus === '註冊失敗') {
            const detail = this.syncError?.message || this.runtimeDiagnosticRows[0]?.message || '可在下方查看最近紀錄';
            return { value: '最近有異常', detail, tone: 'warn' };
          }
          const recentWarning = this.runtimeDiagnosticRows.find(row => ['warning', 'error'].includes(row.tone)
            && Date.now() - Date.parse(row.at) <= 30 * 60 * 1000);
          if (recentWarning) {
            return { value: '最近有提醒', detail: recentWarning.message, tone: 'warn' };
          }
          return {
            value: '運作穩定',
            detail: '目前沒有新的異常提醒。',
            tone: 'ok'
          };
        },
        systemStatusTone() {
          if (this.cloudStatus === 'error' || this.cloudStatus === 'conflict' || this.cloudBackupHealth.status === 'error' || this.safetyReport?.status === 'error' || this.runtimeMonitorSummary.tone === 'error') return 'error';
          if (this.updateAvailable || this.cloudRestorePending || this.cloudMigrationNeeded || this.cloudSyncPending || this.backupReminder.due || this.cloudBackupHealth.status === 'warning' || this.safetyReport?.status === 'warning' || this.runtimeStatusSummary.tone === 'warn' || this.runtimeMonitorSummary.tone === 'warn') return 'warn';
          return 'ok';
        },
        systemStatusTitle() {
          if (this.systemStatusTone === 'error') return '需要處理';
          if (this.systemStatusTone === 'warn') return '有提醒';
          return '系統正常';
        },
        systemStatusDetail() {
          if (this.systemStatusTone === 'error') return '資料或雲端狀態有異常，請先處理紅色項目。';
          if (this.systemStatusTone === 'warn') return '目前可使用，但建議先完成提醒項目。';
          return '版本、資料、備份與雲端狀態都正常。';
        },
        deletionReviewTab() {
          if (!this.manualCloudMode || this.cloudPendingWrite || this.pendingCloseoutUnlocks.some(row => row.owner === this.authUser?.id)
            || this.visibleRowDeletionQueue.some(row => row.state === 'pending')) return '';
          const review = this.visibleRowDeletionQueue.find(row => row.state === 'review');
          return review ? (review.table === 'inventory' ? 'inventory' : 'expenses') : '';
        },
        waitingForUpload() {
          return Boolean(this.manualCloudMode && this.manualChangesPending && !this.cloudConflict &&
            !this.cloudRestorePending && !this.storageRecoveryBlocked && !this.cloudMigrationNeeded && !this.deletionReviewTab &&
            (!this.cloudReceiveReview || this.cloudReceiveReview.waitingForUpload));
        },
        uploadBusy() {
          return Boolean(this.manualUpload || this.syncing || this.cloudVersionChecking || this.cloudSyncInFlight ||
            this.cloudStatus === 'loading' || this.rowDeletionSyncing || this.deviceRecoveryBusy);
        },
        uploadBlocked() {
          return Boolean(this.cloudConflict || this.cloudRestorePending || this.storageRecoveryBlocked || this.cloudMigrationNeeded);
        },
        safetySyncLine() {
          if (this.storageRecoveryBlocked || this.cloudRestorePending) return '本機資料受保護，同步已暫停';
          if (this.cloudConflict || this.cloudStatus === 'conflict') return '雲端版本衝突，請確認後再同步';
          if (this.manualCloudMode && this.manualUpload) return '正在上傳這台的修改';
          if (this.deletionReviewTab) return this.deletionReviewTab === 'expenses' ? '支出刪除待核對' : '庫存刪除待核對';
          if (this.cloudStatus === 'error') return '雲端同步失敗，本機資料保留';
          if (this.rowDeletionError && this.visibleRowDeletionQueue.length) return this.rowDeletionError;
          if (this.waitingForUpload) return this.online ? '已存本機，待上傳' : '離線中，修改已存本機';
          if (this.cloudReceiveReview) {
            if (this.cloudReceiveReview.pendingConflict) return '同一筆在兩台裝置都有修改，請選擇要保留的版本';
            if (this.cloudReceiveReview.pendingChecked) return this.cloudReceiveReview.otherEditsPending
              ? '已部分上傳，其餘差異保留在本機' : '還有無法核對的差異，兩邊資料都已保留';
            return this.cloudPendingWrite ? '本機修改等待比對，兩邊都已保留' : '本機與雲端不同，均已保留';
          }
          if (this.cloudPullIssue) return '讀取雲端更新卡住，本機資料仍保留';
          if (this.cloudMigrationNeeded) return '等待首次搬移';
          if (!this.online && this.cloudPendingWrite) return '離線中，本機修改尚未上傳';
          if (this.cloudSyncInFlight || this.cloudStatus === 'syncing') return '正在同步到雲端';
          if (this.cloudSyncTimer || this.cloudSyncPending) return '本機修改等待同步';
          if (this.cloudPendingWrite) return '本機有尚未上傳的修改';
          return '';
        },
        manualChangesPending() {
          const owner = this.authUser?.id;
          return Boolean(this.cloudPendingWrite || this.visibleRowDeletionQueue.length ||
            this.pendingCloseoutUnlocks.some(row => row.owner === owner));
        },
        currentManualUploadReceipt() {
          const owner = this.authUser?.id;
          if (!owner) return null;
          return this.manualUploadReceipt?.owner === owner ? this.manualUploadReceipt
            : safeParse(localStorage.getItem(`momo_manual_upload_receipt_${owner}`), null);
        },
        visibleRowDeletionQueue() {
          const owner = this.authUser?.id || this.rowDeletionOwner();
          return Array.isArray(this.rowDeletionQueue) ? this.rowDeletionQueue.filter(row => row?.owner === owner) : [];
        },
        visibleExpenseDeletionQueue() {
          return this.visibleRowDeletionQueue.filter(row => (row.table || 'expenses') === 'expenses');
        },
        visibleInventoryDeletionQueue() {
          return this.visibleRowDeletionQueue.filter(row => row.table === 'inventory');
        },
        syncStageRows() {
          const time = value => value ? this.formatDateTime(value) : '尚無紀錄';
          const calendar = this.calendarAutoSyncState || {};
          return [
            { key: 'calendar', label: '上次讀取行事曆', value: time(calendar.lastReadAt || calendar.lastSuccessAt) },
            { key: 'device', label: '上次行事曆存入本機', value: time(calendar.lastSavedAt) },
            { key: 'cloud', label: '上次雲端同步成功', value: time(this.cloudLastSync) },
            { key: 'backup', label: '上次雲端備份成功', value: time(this.lastCloudBackupAt) }
          ];
        },
        safetyCurrentSync() {
          if (this.safetySyncLine) return this.safetySyncLine;
          if (!this.online) return '離線中，顯示本機資料';
          if (this.cloudStatus === 'loading' || this.cloudVersionChecking) return '正在讀取雲端';
          if (!this.cloudReady) return '目前顯示本機資料';
          return this.cloudStatus === 'synced' ? '雲端已同步' : '已連接雲端';
        },
        safetyPageSummary() {
          const errors = this.safetyActionRows.filter(item => item.severity === 'error').length;
          const warnings = this.safetyActionRows.length - errors + (this.cloudReceiveReview && !this.waitingForUpload ? 1 : 0);
          return { tone: errors ? 'error' : warnings ? 'warn' : 'ok',
            text: errors ? `${errors} 項錯誤待處理` : warnings ? `${warnings} 項待確認` : '目前沒有待辦' };
        },
        safetyActionRows() {
          const rows = [
            ...this.dataCorrectionItems.map(issue => ({ issue, key: 'review:' + issue.key, review: true })),
            ...this.systemHealthIssueRows.map(issue => ({ issue, key: `health:${issue.source}:${issue.code}:${issue.message}`, review: false }))
          ];
          if (this.calendarSyncProblem) {
            rows.push({ key: 'calendar-connection', review: false, issue: {
              code: 'calendar_connection_failed', severity: 'error', title: this.syncError.title || '行事曆同步失敗',
              message: this.syncError.message, sourceLabel: '行事曆', actionLabel: '查看同步'
            } });
          }
          if (this.cloudPullIssue && !this.cloudConflict && !this.cloudReceiveReview && this.cloudStatus !== 'error') {
            rows.push({ key: 'cloud-pull-blocked', review: false, issue: {
              code: 'cloud_pull_blocked', severity: 'error', title: '暫時無法接收雲端更新',
              message: this.cloudPullIssue, sourceLabel: '雲端', actionLabel: '重新檢查連線'
            } });
          }
          return rows.sort((a, b) => Number(b.issue.severity === 'error') - Number(a.issue.severity === 'error'));
        },
        systemStatusItems() {
          const cloudTone = this.cloudStatus === 'error' || this.cloudStatus === 'conflict'
            ? 'error'
            : this.cloudRestorePending || this.cloudMigrationNeeded || this.cloudSyncPending || this.cloudSyncInFlight
              ? 'warn'
              : this.cloudReady
                ? 'ok'
                : this.authConfig.configured
                  ? 'warn'
                  : 'neutral';
          const safetyTone = this.safetyReport?.status === 'error'
            ? 'error'
            : this.safetyReport?.status === 'warning'
              ? 'warn'
              : this.safetyReport?.status === 'ok'
                ? 'ok'
                : 'neutral';
          return [
            {
              key: 'version',
              label: '版本',
              value: this.updateAvailable ? '有新版' : this.pwaStatusText,
              detail: `${this.appVersion} · ${this.pwaLastCheckedText}`,
              tone: this.updateAvailable ? 'warn' : 'ok'
            },
            {
              key: 'cloud',
              label: '雲端',
              value: this.cloudStatus === 'syncing' ? '同步中' : this.cloudStatus === 'conflict' ? '衝突待處理' : this.cloudRestorePending ? '還原保護中' : this.cloudMigrationNeeded ? '待搬移' : this.cloudReady ? '已連接' : this.authConfig.configured ? '待確認' : '本機模式',
              detail: this.cloudMessage || (this.cloudReady ? '雲端資料可用' : '目前以本機資料為主'),
              tone: cloudTone
            },
            {
              key: 'runtime',
              label: '啟動與同步',
              value: this.runtimeStatusSummary.value,
              detail: this.runtimeStatusSummary.detail,
              tone: this.runtimeStatusSummary.tone
            },
            {
              key: 'monitor',
              label: '自動監控',
              value: this.runtimeMonitorSummary.value,
              detail: this.runtimeMonitorSummary.detail,
              tone: this.runtimeMonitorSummary.tone
            },
            {
              key: 'backup',
              label: '備份',
              value: this.backupReminder.due ? '備份待重試' : this.cloudBackupHealth.title,
              detail: this.cloudReady ? this.cloudBackupHealth.detail : this.backupSummaryText,
              tone: this.cloudBackupHealth.status === 'error' ? 'error' : this.cloudBackupHealth.status === 'warning' ? 'warn' : this.backupReminder.tone
            },
            {
              key: 'safety',
              label: '安全檢查',
              value: this.safetySummaryText,
              detail: this.safetyReport?.checkedAt ? `最後檢查 ${this.formatDateTime(this.safetyReport.checkedAt)}` : `本機資料 ${this.localDataCount} 筆`,
              tone: safetyTone
            }
          ];
        },
        backupSnapshotRows() {
          return (Array.isArray(this.backupSnapshots) ? this.backupSnapshots : [])
            .filter(snapshot => snapshot?.id && snapshot?.createdAt)
            .map(snapshot => {
              const counts = snapshot.counts || {};
              const sizeBytes = Math.max(0, Number(snapshot.sizeBytes) || 0);
              return {
                ...snapshot,
                reasonLabel: this.backupReasonLabel(snapshot.reason),
                totalRecords: Object.values(counts).reduce((sum, value) => sum + (Number(value) || 0), 0),
                counts,
                sizeBytes,
                sizeText: sizeBytes ? this.formatBytes(sizeBytes) : '既有快照',
                tone: snapshot.integrityStatus === 'error' ? 'error' : snapshot.integrityStatus === 'warning' ? 'warn' : 'ok'
              };
            })
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        },
        visibleBackupSnapshotRows() {
          return this.backupSnapshotRows.slice(0, this.safetyLocalSnapshotLimit);
        },
        backupSnapshotSummary() {
          const latest = this.backupSnapshotRows[0] || null;
          return {
            count: this.backupSnapshotRows.length,
            latest,
            title: latest ? `${this.backupSnapshotRows.length} 份本機快照` : '尚無本機快照',
            detail: latest ? `最近 ${this.formatBackupTime(latest.createdAt)} · ${latest.reasonLabel}` : '建立快照後，可從此頁下載或還原。'
          };
        },
        cloudRestoreReadyToConfirm() {
          const expected = String(this.cloudRestoreDraft?.backup?.backupDate || '').trim();
          return Boolean(expected
            && String(this.cloudRestoreConfirmText || '').trim() === expected
            && this.cloudRestoreDraft?.preview?.riskTone !== 'error');
        },
        cloudBackupRows() {
          return (Array.isArray(this.cloudBackups) ? this.cloudBackups : [])
            .map(row => this.normalizeCloudBackupRow(row))
            .filter(row => row.backupDate || row.createdAt)
            .sort((a, b) => String(b.backupDate || b.createdAt).localeCompare(String(a.backupDate || a.createdAt))
              || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        },
        visibleCloudBackupRows() {
          return this.safetyShowAllCloudBackups ? this.cloudBackupRows : this.cloudBackupRows.slice(0, 5);
        },
        cloudBackupSummary() {
          if (!this.authConfig.configured) {
            return { count: 0, latest: null, status: 'neutral', title: '未啟用雲端', detail: '目前只使用本機快照與 JSON 備份。' };
          }
          if (!this.authUser || !this.authSession?.access_token) {
            return { count: 0, latest: null, status: 'warn', title: '尚未登入', detail: '登入 Supabase 後可查看雲端備份清單。' };
          }
          if (!this.cloudReady) {
            return {
              count: 0,
              latest: null,
              status: this.cloudRestorePending || this.cloudMigrationNeeded ? 'warn' : 'neutral',
              title: this.cloudRestorePending ? '還原保護中' : this.cloudMigrationNeeded ? '待首次搬移' : '雲端待確認',
              detail: this.cloudMessage || '完成雲端初始化後可建立正式備份。'
            };
          }
          if (this.cloudBackupStatus === 'loading') {
            return { count: this.cloudBackupRows.length, latest: this.cloudBackupRows[0] || null, status: 'warn', title: '讀取中', detail: '正在載入 Supabase 備份清單。' };
          }
          if (this.cloudBackupStatus === 'restoring') {
            return { count: this.cloudBackupRows.length, latest: this.cloudBackupRows[0] || null, status: 'warn', title: '還原中', detail: '正在讀取雲端備份並套用到目前裝置。' };
          }
          if (this.cloudBackupStatus === 'error') {
            return { count: this.cloudBackupRows.length, latest: this.cloudBackupRows[0] || null, status: 'error', title: '雲端備份異常', detail: this.cloudBackupError || '備份清單讀取失敗。' };
          }
          const latest = this.cloudBackupRows[0] || null;
          return {
            count: this.cloudBackupRows.length,
            latest,
            status: latest ? 'ok' : 'neutral',
            title: latest ? `已載入 ${this.cloudBackupRows.length} 份` : this.cloudBackupsLoadedAt ? '尚無雲端備份' : '備份清單未開啟',
            detail: latest
              ? `最近 ${this.formatBackupTime(latest.createdAt, latest.backupDate)} · ${latest.totalRecords} 筆`
              : '建立雲端備份後，可從此頁下載或還原。'
          };
        },
        cloudBackupHealth() {
          const today = this.backupDay();
          const rows = this.cloudBackupRows;
          const latest = rows[0] || null;
          const issues = [];
          const addIssue = (severity, type, message, extra = {}) => {
            issues.push({
              id: `backup-${type}-${today}-${issues.length}`,
              type,
              code: type,
              severity,
              message,
              at: new Date().toISOString(),
              ...extra
            });
          };
          const totalFromCounts = counts => ['customers', 'orders', 'prepaidLedger', 'expenses', 'inventory']
            .reduce((sum, key) => sum + (Number(counts?.[key]) || 0), 0);
          const localCounts = {
            customers: this.customers?.length || 0,
            orders: this.orders?.length || 0,
            prepaidLedger: this.prepaidLedger?.length || 0,
            expenses: this.expenses?.length || 0,
            inventory: this.inventory?.length || 0
          };
          const localTotal = totalFromCounts(localCounts);

          if (!this.authConfig.configured) {
            return {
              status: 'neutral',
              title: '雲端未啟用',
              detail: '目前使用本機快照與 JSON 備份。',
              issues,
              latest,
              hasToday: false,
              localTotal
            };
          }
          if (!this.authUser || !this.authSession?.access_token) {
            return {
              status: 'neutral',
              title: '雲端未登入',
              detail: '登入後可使用雲端備份；本機仍可下載 JSON。',
              issues,
              latest,
              hasToday: false,
              localTotal
            };
          }
          if (!this.cloudReady) {
            return {
              status: this.cloudMigrationNeeded ? 'warning' : 'neutral',
              title: this.cloudMigrationNeeded ? '待首次搬移' : '雲端待確認',
              detail: this.cloudMessage || '完成雲端初始化後會自動檢查備份。',
              issues,
              latest,
              hasToday: false,
              localTotal
            };
          }

          if (this.cloudBackupStatus === 'error') {
            addIssue('error', 'cloud_backup_error', this.cloudBackupError || '雲端備份清單讀取失敗。');
          }
          const hasToday = rows.some(row => row.backupDate === today);

          if (latest) {
            const latestTotal = Number(latest.totalRecords) || totalFromCounts(latest.counts);
            const previous = rows.find(row => row.id !== latest.id || row.backupDate !== latest.backupDate);
            const previousTotal = previous ? (Number(previous.totalRecords) || totalFromCounts(previous.counts)) : 0;
            if (previousTotal >= 20 && latestTotal < Math.floor(previousTotal * 0.85)) {
              addIssue('warning', 'cloud_backup_volume_drop', `最新雲端備份比上一份少 ${previousTotal - latestTotal} 筆，請確認是否為正常操作。`, {
                backupDate: latest.backupDate,
                totalRecords: latestTotal,
                previousTotal
              });
            }

            ['customers', 'orders', 'prepaidLedger', 'expenses'].forEach(key => {
              const current = Number(latest.counts?.[key]) || 0;
              const prior = Number(previous?.counts?.[key]) || 0;
              if (prior >= 20 && current <= prior - 5 && current < Math.floor(prior * 0.85)) {
                const labels = { customers: '顧客', orders: '業績', prepaidLedger: '儲值帳本', expenses: '支出' };
                addIssue('warning', 'cloud_backup_count_drop', `最新雲端備份的${labels[key]}筆數從 ${prior} 降到 ${current}，請確認是否正常。`, {
                  backupDate: latest.backupDate,
                  countKey: key,
                  current,
                  prior
                });
              }
            });
          }

          const errorCount = issues.filter(issue => issue.severity === 'error').length;
          const warningCount = issues.filter(issue => issue.severity !== 'error').length;
          const status = errorCount ? 'error' : warningCount ? 'warning' : 'ok';
          return {
            status,
            title: status === 'ok' ? (latest ? '最近備份已保留' : '隨時可手動備份') : errorCount ? '備份異常' : '備份需確認',
            detail: latest
              ? `最近 ${this.formatBackupTime(latest.createdAt, latest.backupDate)} · ${latest.totalRecords} 筆`
              : this.cloudBackupSummary.detail,
            issues,
            latest,
            hasToday,
            localTotal
          };
        },
        localStorageUsageBytes() {
          return this.safetyReport?.storageBytes ?? this.measureLocalStorage().totalBytes;
        },
        localStorageBreakdownText() {
          const size = this.safetyReport?.storageBreakdown || this.measureLocalStorage();
          return `帳目與操作紀錄 ${this.formatBytes(size.businessBytes)} · 舊備份與備查 ${this.formatBytes(size.legacyBytes)}`;
        },
        localDiagnosticSpaceRows() {
          return Object.entries({ calendar: '行事曆同步報告與狀態', runtime: '系統診斷紀錄' }).map(([id, label]) => {
            const usage = this.localDiagnosticUsage[id];
            const keys = id === 'calendar' ? [LOCAL_DIAGNOSTIC_KEYS.calendar, 'momo_last_sync_time', 'momo_sync_error', 'momo_calendar_auto_sync_state']
              : [LOCAL_DIAGNOSTIC_KEYS.runtime, this.runtimeSessionStorageKey()];
            let localBytes = 0;
            try {
              for (const key of keys) {
                const value = localStorage.getItem(key);
                if (value !== null) localBytes += new Blob([key, value]).size;
              }
            } catch (_) { localBytes = null; }
            return { id, label, localBytes, ...usage };
          });
        },
        localBackupSpaceText() {
          const known = this.backupSnapshotRows.filter(row => !row.legacyLocal && row.sizeBytes > 0);
          const bytes = known.reduce((total, row) => total + row.sizeBytes, 0);
          return `${known.length} 份已量測 · 約 ${this.formatBytes(bytes)}`;
        },
        localStorageUsagePercent() {
          return Math.min(100, Math.round(this.localStorageUsageBytes / (5 * 1024 * 1024) * 100));
        },
        localStorageUsageText() {
          return this.formatBytes(this.localStorageUsageBytes);
        },
        healthIssueRows() {
          const rows = [];
          const seen = new Set();
          const add = (source, issue = {}) => {
            const message = String(issue.message || '').trim();
            if (!message) return;
            const severity = issue.severity === 'error' ? 'error' : 'warning';
            const key = message.toLowerCase();
            if (seen.has(key)) return;
            seen.add(key);
            rows.push({
              ...issue,
              source,
              severity,
              tone: severity === 'error' ? 'error' : 'warn',
              sourceLabel: source === 'integrity' ? '完整性' : source === 'safety' ? '安全' : source === 'sync' ? '同步' : '營運',
              actionLabel: issue.tab
                ? '前往處理'
                : issue.code === 'backup_due' || issue.code === 'backup_error' || issue.code === 'cloud_backup_empty'
                  ? '建立備份'
                  : issue.code === 'cloud_backup_error'
                    ? '刷新清單'
                    : issue.code === 'pwa_update_available'
                      ? '套用新版'
                      : '查看'
            });
          };

          (this.safetyReport?.issues || [])
            .filter(issue => !['integrity_warning', 'integrity_error', 'cloud_pending_write', 'cloud_pending', 'local_version_changes'].includes(issue.code))
            .filter(issue => issue.code !== 'cloud_upload_waiting' || !(this.cloudSyncTimer || this.cloudSyncInFlight || this.cloudSyncPending))
            .forEach(issue => add('safety', issue));
          (this.integrityReport?.issues || []).forEach(issue => add('integrity', issue));
          (this.pendingActionSummary?.anomalyItems || []).forEach(issue => add('operation', issue));
          (this.syncIssueItems || []).slice(0, 20).forEach(issue => {
            if (issue.severity === 'error' || ['unmatched_service_config', 'zero_amount', 'invalid_mixed_payment', 'date_locked'].includes(issue.type)) {
              add('sync', {
                severity: issue.severity === 'error' ? 'error' : 'warning',
                code: issue.type,
                message: issue.message,
                tab: issue.orderId ? 'orders' : '',
                orderId: issue.orderId,
                customerId: issue.customerId,
                serviceName: issue.serviceName
              });
            }
          });

          const order = { error: 0, warning: 1 };
          return rows.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
        },
        visibleHealthIssueRows() {
          return this.healthIssueRows.slice(0, this.safetyShowAllIssues ? 50 : 3);
        },
        systemHealthIssueRows() {
          const correctionMessages = new Set(this.allDataCorrectionItems.map(issue => String(issue.message || '').trim()));
          return this.healthIssueRows.filter(issue => !correctionMessages.has(String(issue.message || '').trim()));
        },
        visibleSystemHealthIssueRows() {
          return this.systemHealthIssueRows.slice(0, this.safetyShowAllIssues ? 50 : 3);
        },
        systemHealthIssueSummary() {
          const errorCount = this.systemHealthIssueRows.filter(issue => issue.severity === 'error').length;
          const warningCount = this.systemHealthIssueRows.filter(issue => issue.severity !== 'error').length;
          return {
            total: this.systemHealthIssueRows.length,
            errorCount,
            warningCount,
            status: errorCount ? 'error' : warningCount ? 'warning' : 'ok'
          };
        },
        healthIssueSummary() {
          const errorCount = this.healthIssueRows.filter(issue => issue.severity === 'error').length;
          const warningCount = this.healthIssueRows.filter(issue => issue.severity !== 'error').length;
          return {
            total: this.healthIssueRows.length,
            errorCount,
            warningCount,
            status: errorCount ? 'error' : warningCount ? 'warning' : 'ok',
            title: errorCount ? `${errorCount} 個錯誤需要修正` : warningCount ? `${warningCount} 個提醒需要確認` : '資料健康正常',
            detail: errorCount || warningCount ? '先處理紅色錯誤，再看黃色提醒。' : '目前沒有阻擋營運的資料問題。'
          };
        },
        mobileMoreActive() {
          return this.showMobileMorePages || this.mobileMoreTabs.some(tab => tab.id === this.activeTab);
        },
        mobileMoreHasAttention() {
          return this.lowStockItems.length > 0 || this.healthIssueSummary.total > 0;
        },
        dataSafetyCards() {
          return [
            {
              key: 'health',
              label: '健康狀態',
              value: this.healthIssueSummary.status === 'ok' ? '正常' : `${this.healthIssueSummary.errorCount} 錯誤`,
              detail: this.healthIssueSummary.status === 'ok' ? this.healthIssueSummary.detail : `${this.healthIssueSummary.warningCount} 提醒 · ${this.integritySummaryText}`,
              tone: this.healthIssueSummary.status === 'error' ? 'error' : this.healthIssueSummary.status === 'warning' ? 'warn' : 'ok'
            },
            {
              key: 'snapshot',
              label: '本機快照',
              value: `${this.backupSnapshotSummary.count} 份`,
              detail: this.backupSnapshotSummary.detail,
              tone: this.backupSnapshotSummary.count ? 'ok' : 'warn'
            },
            {
              key: 'cloud_backup',
              label: '雲端備份',
              value: this.cloudBackupHealth.title,
              detail: this.cloudBackupHealth.detail,
              tone: this.cloudBackupHealth.status === 'error'
                ? 'error'
                : this.cloudBackupHealth.status === 'warning'
                  ? 'warn'
                  : this.cloudBackupHealth.status === 'ok'
                    ? 'ok'
                    : 'neutral'
            },
            {
              key: 'cloud',
              label: '雲端狀態',
              value: this.cloudReady ? '已連接' : this.cloudRestorePending ? '還原保護中' : this.cloudMigrationNeeded ? '待搬移' : this.authConfig.configured ? '待登入' : '本機',
              detail: this.cloudReady ? this.cloudBackupSummary.detail : (this.cloudMessage || '目前以本機資料為主'),
              tone: this.cloudStatus === 'error' || this.cloudStatus === 'conflict' || this.cloudBackupSummary.status === 'error'
                ? 'error'
                : this.cloudRestorePending || this.cloudMigrationNeeded || this.cloudSyncPending || this.cloudBackupSummary.status === 'warn'
                  ? 'warn'
                  : this.cloudReady
                    ? 'ok'
                    : 'neutral'
            },
            {
              key: 'storage',
              label: '本機容量',
              value: this.localStorageUsageText,
              detail: `約使用 ${this.localStorageUsagePercent}% · ${this.localDataCount} 筆業務資料`,
              tone: this.localStorageUsagePercent >= 80 ? 'error' : this.localStorageUsagePercent >= 60 ? 'warn' : 'ok'
            }
          ];
        },
        quickServiceOptions() {
          const counts=new Map();
          for(const o of this.accountingOrders) if(o.paymentMethod!=='儲值進帳') counts.set(o.serviceName,(counts.get(o.serviceName)||0)+1);
          return this.servicesConfig
            .filter(service => service?.name)
            .sort((a,b)=>(counts.get(b.name)||0)-(counts.get(a.name)||0))
            .slice(0, 8)
            .map(service => ({
              name: service.name,
              price: Number(service.price) || null
            }));
        },
        isTopupForm() { return this.newOrder.paymentMethod === '儲值進帳'; },
        topupAccounts() {
          return this.isTopupForm && this.newOrder.customerName.trim()
            ? this.findCustomersByName(this.newOrder.customerName) : [];
        },
        topupBalance() {
          const account = this.customerMap[this.newOrder.customerId] ||
            (this.topupAccounts.length===1 ? this.topupAccounts[0] : null);
          if (!account && (this.topupAccounts.length || !this.newOrder.customerName.trim())) return null;
          return Number(this.prepaidTotalsByCustomer[account?.id]?.balance || 0);
        },
        newOrderWarningsPreview() {
          const amount = Number(this.newOrder.amount) || 0;
          const serviceName = String(this.newOrder.serviceName || '').trim();
          if (!this.newOrder.date || !this.newOrder.customerName || !serviceName || amount <= 0) return [];
          const selected = this.customerMap[this.newOrder.customerId];
          const matches = selected ? [] : this.findCustomersByName(this.newOrder.customerName);
          if (!MomoCore.isDirectPayment(this.newOrder.paymentMethod) && !selected && matches.length > 1) {
            return [`・找到 ${matches.length} 位同名顧客，請先從清單選擇正確顧客`];
          }
          const customer = selected || matches[0] || null;
          return this.collectNewOrderWarnings(customer, amount, Number(this.newOrder.cashAmount) || 0, serviceName);
        },
        yearOptions() {
          // 動態產生：當年前後各一年 + 資料中出現的年份
          const curYear = new Date().getFullYear();
          const years = new Set([
            String(curYear - 1),
            String(curYear),
            String(curYear + 1),
            this.selectedYear
          ]);
          this.orders.forEach(o => {
            const y = o.date.split('-')[0];
            if (y) years.add(y);
          });
          return Array.from(years).sort();
        },
        monthOptions() {
          return ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
        },

        rawCustomerMap() {
          return Object.fromEntries(this.customers.map(customer => [customer.id, customer]));
        },
        customerMap() {
          const map = { ...this.rawCustomerMap };
          this.customers.forEach(customer => {
            const terminalId = customer?.mergedIntoCustomerId ? this.resolveMergedCustomerId(customer.id) : null;
            const target = terminalId ? this.rawCustomerMap[terminalId] : null;
            if (target) map[customer.id] = target;
          });
          return map;
        },
        activeCustomers() {
          return this.customers.filter(customer => !customer?.archivedAt && !customer?.mergedIntoCustomerId);
        },
        customerTitleGroups() {
          return MomoCore.buildCustomerTitleGroups(this.customers);
        },
        customerOptions() {
          return [...this.activeCustomers].sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hant'));
        },
        prepaidTotalsByCustomer() {
          const totals = {};
          this.prepaidLedger.forEach(entry => {
            if (!entry.customerId) return;
            const customerId = this.resolveMergedCustomerId(entry.customerId);
            if (!totals[customerId]) totals[customerId] = { balance: 0, topupNet: 0, debitNet: 0 };
            const signedAmount = Number(entry.signedAmount) || 0;
            totals[customerId].balance += signedAmount;
            if (entry.bucket === 'topup') totals[customerId].topupNet += signedAmount;
            if (entry.bucket === 'debit') totals[customerId].debitNet += signedAmount;
          });
          Object.values(totals).forEach(total => {
            total.prepaidIn = Math.max(0, total.topupNet);
            total.prepaidOut = Math.max(0, -total.debitNet);
          });
          return totals;
        },

        // 會計唯一訂單：Calendar 以 Order ID 去重；若舊資料已有重複，
        // 僅採最後同步的一筆，其他列保留供完整性檢查與稽核。
        cloudOrdersPeriod() {
          return this.selectedMonth === 'All' ? `${this.selectedYear}-` : `${this.selectedYear}-${this.selectedMonth}-`;
        },
        cloudOrdersForPeriod() {
          return (this.cloudReceiveReview?.allOrders || []).filter(row => row.date.startsWith(this.cloudOrdersPeriod));
        },
        accountingOrders() { return this.accountingRowsFrom(this.orders,this.operatingToday); },

        // 當期全部有效業績（不受搜尋與明細篩選影響）
        ledgerOrders() {
          return this.accountingOrders.filter(o => {
            const [y, m] = o.date.split('-');
            const yearMatch  = y === this.selectedYear;
            const monthMatch = this.selectedMonth === 'All' || m === this.selectedMonth;
            const validName  = this.isOrderActive(o) && o.customerName && o.customerName.trim() && !this.isBlockedSlot(o.customerName);
            return yearMatch && monthMatch && validName;
          }).sort((a, b) => b.date.localeCompare(a.date));
        },
        ledgerKpis(){
          return MomoCore.calculatePeriodKpis(this.ledgerOrders,this.periodExpenses);
        },
        periodOrders(){
          if(!this.ordersCustomerHistoryId) return this.ledgerOrders;
          return this.accountingOrders.filter(o=>o.customerName?.trim() && !this.isBlockedSlot(o.customerName)
            && this.customerDisplayGroup(o.customerId,o.customerName)?.id===this.ordersCustomerHistoryId)
            .sort((a,b)=>b.date.localeCompare(a.date));
        },
        // 搜尋與篩選後的明細
        filteredOrders() {
          return this.periodOrders.filter(o => {
            const query = String(this.ordersSearchQuery || '').toLowerCase();
            const searchableName = MomoCore.customerTitle(o.customerName);
            const nameMatch = this.locatedOrder && this.ordersSearchQuery===this.locatedOrder.label ? o.id===this.locatedOrder.id : !query || `${o.id} ${o.orderId || ''} ${o.customerName || ''} ${searchableName} ${o.serviceName || ''}`.toLowerCase().includes(query);
            const cat = o.category || this.classifyCategory(o.serviceName);
            const catMatch   = this.ordersFilterCategory === 'All' || cat === this.ordersFilterCategory;
            const payMatch   = this.ordersFilterPayment  === 'All' || o.paymentMethod === this.ordersFilterPayment;
            return nameMatch && catMatch && payMatch;
          });
        },
        ordersFilterActive() {
          return Boolean(this.ordersSearchQuery || this.ordersFilterCategory !== 'All' || this.ordersFilterPayment !== 'All');
        },
        ordersAdvancedFilterCount() {
          return Number(this.ordersFilterCategory !== 'All') + Number(this.ordersFilterPayment !== 'All');
        },
        ordersLedgerScope() {
          return JSON.stringify([this.selectedYear, this.selectedMonth, this.ordersCustomerHistoryId,
            this.ordersSearchQuery, this.ordersFilterCategory, this.ordersFilterPayment]);
        },
        filteredOrdersTotal() {
          return this.filteredOrders.reduce((sum, order) => sum + (Number(order.amount) || 0), 0);
        },

        // Grouped Orders by Date
        groupedOrders() {
          const groups = {};
          this.filteredOrders.forEach(o => {
            if (!groups[o.date]) {
              groups[o.date] = {
                date: o.date,
                weekday: this.getWeekday(o.date),
                weekKey: this.getWeekStart(o.date),  // E: 所屬週起始日
                orders: [],
                dayTotal: 0
              };
            }
            groups[o.date].orders.push(o);
            groups[o.date].dayTotal += (Number(o.amount) || 0);
          });
          return Object.values(groups).sort((a, b) => b.date.localeCompare(a.date));
        },
        visibleOrderGroups() {
          return this.groupedOrders.slice(0, this.ordersVisibleDayCount);
        },
        ordersPeriodAttendance() {
          const services = this.periodOrders.filter(order => order.paymentMethod !== '儲值進帳' && !this.isCorrectionSlip(order));
          return this.summarizeSettlementAttendance(services, []);
        },
        // 當期全部支出（不受支出頁搜尋與分類篩選影響）
        salaryProjection() {
          const orders=this.accountingOrders.filter(o=>o.customerName?.trim() && !this.isBlockedSlot(o.customerName));
          const locks=this.closeoutRecords || {};
          const salary=MomoCore.salaryProjection(orders,this.expenses,locks,this.operatingToday);
          return MomoCore.fixedCostProjection(salary,this.fixedRules,locks,this.operatingToday);
        },
        salaryPeriod() {
          return this.selectedYear+'-'+this.selectedMonth;
        },
        autoSalaryEnabled() {
          return this.selectedMonth!=='All' && this.salaryPeriod>='2026-12';
        },
        periodExpenses() {
          return this.salaryProjection.rows.filter(e => {
            const [y, m] = e.date.split('-');
            const yearMatch = y === this.selectedYear;
            const monthMatch = this.selectedMonth === 'All' || m === this.selectedMonth;
            return yearMatch && monthMatch;
          }).sort((a, b) => b.date.localeCompare(a.date));
        },
        expenseMatch() {
          return this.locatedExpense && this.expenseSearchQuery===this.locatedExpense.label &&
            this.periodExpenses.some(e=>e.id===this.locatedExpense.id) ? this.locatedExpense : null;
        },
        filteredExpenses() {
          const query = this.expenseSearchQuery.trim().toLowerCase();
          if(this.expenseMatch) return this.periodExpenses.filter(e=>e.id===this.expenseMatch.id);
          return this.periodExpenses.filter(expense => {
            const categoryMatch = this.expenseFilterCategory === 'All' || expense.category === this.expenseFilterCategory;
            const searchMatch = !query
              || String(expense.notes || '').toLowerCase().includes(query)
              || String(expense.category || '').toLowerCase().includes(query);
            return categoryMatch && searchMatch;
          });
        },
        expenseFilterActive() {
          return Boolean(this.expenseSearchQuery || this.expenseFilterCategory !== 'All');
        },
        filteredExpensesTotal() {
          return this.filteredExpenses.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);
        },
        matchingFixed(){
          const d=this.newExpense;
          return this.salaryProjection.rows.filter(e=>e.accruedFixed && e.date.slice(0,7)===d.date?.slice(0,7)
            && e.category===d.category);
        },
        expenseTemplateCards() {
          const validExpenses = [...(this.expenses || [])]
            .filter(expense => expense?.date && Number(expense.amount) > 0)
            .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
          return this.expenseQuickPresets.map((preset) => {
            const lastExpense = validExpenses.find(expense => {
              if (expense.category !== preset.category) return false;
              const note = String(expense.notes || '');
              const keyword = String(preset.notes || preset.label || '').trim();
              return !keyword || note.includes(keyword) || note.includes(String(preset.label || '').trim());
            }) || null;
            const presetAmount = Number(preset.amount) > 0 ? Number(preset.amount) : null;
            const lastAmount = lastExpense ? Number(lastExpense.amount) || null : null;
            const suggestedAmount = presetAmount || (preset.reuseLastAmount ? lastAmount : null);
            return {
              ...preset,
              lastAmount,
              lastDate: lastExpense?.date || '',
              suggestedAmount
            };
          });
        },
        groupedExpenses() {
          const groups = {};
          this.filteredExpenses.forEach(expense => {
            if(expense.accruedSalary || expense.accruedFixed) return;
            if (!groups[expense.date]) {
              groups[expense.date] = {
                date: expense.date,
                weekday: this.getWeekday(expense.date),
                expenses: [],
                dayTotal: 0
              };
            }
            groups[expense.date].expenses.push(expense);
            groups[expense.date].dayTotal += Number(expense.amount) || 0;
          });
          return Object.values(groups).sort((a, b) => b.date.localeCompare(a.date));
        },
        expensesSummary() {
          const total = this.periodExpenses.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);
          const categoryTotals = {};
          this.periodExpenses.forEach(expense => {
            categoryTotals[expense.category] = (categoryTotals[expense.category] || 0) + (Number(expense.amount) || 0);
          });
          const topCategory = Object.entries(categoryTotals).sort((a, b) => b[1] - a[1])[0] || ['-', 0];
          return { total, count: this.periodExpenses.length, topCategory: topCategory[0], topCategoryAmount: topCategory[1] };
        },
        expenseHealthSummary() {
          const revenue = Number(this.kpis?.revenue) || 0;
          const total = this.expensesSummary.total;
          const count = this.expensesSummary.count;
          const ratio = revenue > 0 ? Math.round(total / revenue * 100) : 0;
          const fixedCategories = ['房租', '水電費', '薪資'];
          const fixed = this.periodExpenses
            .filter(expense => fixedCategories.includes(expense.category))
            .reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);
          const material = this.periodExpenses
            .filter(expense => expense.category === '材料費')
            .reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);
          const avg = count ? Math.round(total / count) : 0;
          const tone = count === 0 ? 'empty' : ratio > 55 && revenue > 0 ? 'warn' : 'ok';
          return {
            revenue,
            total,
            count,
            ratio,
            fixed,
            material,
            avg,
            anomalies: [],
            tone,
            message: count === 0
              ? '本期尚無支出紀錄'
              : revenue > 0
              ? `支出占營業額 ${ratio}%${tone === 'warn' ? '，可留意本月支出' : ''}`
              : '尚無營業額可比較'
          };
        },
        expenseAnomalies() {
          const today = new Date().toLocaleDateString('sv-SE');
          const total = this.expensesSummary.total;
          return this.periodExpenses.flatMap(expense => {
            const issues = this.expenseWarnings(expense, total);
            return issues.map(issue => ({
              ...issue,
              expenseId: expense.id,
              date: expense.date,
              category: expense.category,
              amount: Number(expense.amount) || 0,
              notes: expense.notes || ''
            }));
          }).filter(issue => issue.date <= today).slice(0, 12);
        },

        // Today's Stats
        todayRevenue() {
          const todayStr = this.operatingToday;
          return this.accountingOrders
            .filter(o => this.isOrderActive(o) && o.date === todayStr && o.customerName && !this.isBlockedSlot(o.customerName) && o.paymentMethod !== '儲值進帳')
            .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
        },
        todayOrdersCount() {
          const todayStr = this.operatingToday;
          return this.accountingOrders.filter(o => !this.isCorrectionSlip(o) && o.date === todayStr && o.customerName && !this.isBlockedSlot(o.customerName) && o.paymentMethod !== '儲值進帳').length;
        },
        todayDateLabel() {
          const [,month,day]=this.operatingToday.split('-');
          return Number(month)+'/'+Number(day)+' '+this.getWeekday(this.operatingToday);
        },
        homeDifferences(){
          return this.selectedMonth==='All' ? this.reportLockDifferences : this.periodDifferences;
        },
        homeComparison(){
          const period=this.cloudOrdersPeriod.slice(0,-1);
          const now=this.operatingToday;
          if(this.selectedMonth==='All'||period>now.slice(0,7))return null;
          const cutoff=period===now.slice(0,7)?Number(now.slice(8)):31;
          const previous=new Date(Date.UTC(+this.selectedYear,+this.selectedMonth-2,1)).toISOString().slice(0,7);
          const prior=this.settlementRowsForPeriod(previous,this.ordersForSettlementPeriod(previous),
            this.expensesForSettlementPeriod(previous))
            .reduce((n,d)=>n+(Number(d.date.slice(8))<=cutoff?d.serviceRevenue:0),0);
          if(prior<=0)return null;
          const current=this.homeMonthSummary.trend.slice(0,cutoff).reduce((n,d)=>n+d.amount,0);
          const delta=current-prior;
          const percent=new Intl.NumberFormat('zh-TW',{style:'percent',signDisplay:'exceptZero',maximumFractionDigits:1}).format(delta/prior);
          return delta===0?'與上月同期持平':`較上月同期 ${percent} · ${delta<0?'−':'+'}NT$ ${this.formatNumber(Math.abs(delta))}`;
        },
        homeMonthSummary() {
          if (this.activeTab !== 'dashboard') return null;
          const { year, month, prefix } = this.homeCurrentPeriod();
          if(month==='All'){
            const rows=this.annualMonthlyData;
            const peak=Math.max(1,...rows.map(m=>Math.abs(m.revenue)));
            const annual=this.annualSummary;
            const service=this.accountingOrders.filter(o=>o.date.startsWith(prefix) && o.customerName &&
              !this.isBlockedSlot(o.customerName) && !this.isCorrectionSlip(o) && o.paymentMethod!=='儲值進帳');
            return {year,month,revenue:annual.totalRevenue,expenses:annual.totalExpenses,profit:annual.netProfit,
              salary:this.salaryProjection.rows.reduce((n,e)=>n+(e.date.startsWith(prefix)&&e.category==='薪資'?Number(e.amount)||0:0),0),
              count:service.length,attendance:this.summarizeSettlementAttendance(service,[]),
              trend:rows.map((m,index)=>({index,label:m.month+' 月',amount:m.revenue,count:m.count,
                height:Math.abs(m.revenue)/peak*100}))};
          }
          const orders = this.ordersForSettlementPeriod(prefix);
          const costs=this.expensesForSettlementPeriod(prefix);
          const days = this.settlementRowsForPeriod(prefix, orders, costs);
          const trend = Array(new Date(+year,+month,0).getDate()).fill(0);
          const counts = trend.slice();
          for (const day of days) {
            const index = Number(day.date.slice(8))-1;
            trend[index] += day.serviceRevenue;
            counts[index] += day.serviceOrdersCount || 0;
          }
          const peak = Math.max(1,...trend.map(Math.abs));
          return {
            year, month,
            salary: costs.filter(e=>e.category==='薪資').reduce((n,e)=>n+Number(e.amount),0),
            profit:days.reduce((sum,day)=>sum+(day.netProfit || 0),0),
            expenses:days.reduce((sum,day)=>sum+(day.expenses || 0),0),
            trend:trend.map((amount,i)=>({ index:i, count:counts[i], label:(i+1)+' 日', amount, height:Math.abs(amount)/peak*100 })),
            revenue: days.reduce((sum, day) => sum + day.serviceRevenue, 0),
            count: days.reduce((sum, day) => sum + day.serviceOrdersCount, 0),
            attendance: this.summarizeSettlementAttendance(
              orders.filter(order => order.paymentMethod !== '儲值進帳' && !this.isCorrectionSlip(order)), days)
          };
        },
        homeRecentEntries() {
          const withinDay = order => Date.parse(order.calendarStart || order.createdAt || '') || 0;
          const compare=(a,b)=>b.date.localeCompare(a.date)||withinDay(b)-withinDay(a)||String(b.id).localeCompare(String(a.id));
          const recent=[];
          for(const order of this.accountingOrders){
            if(!order.date?.startsWith(this.cloudOrdersPeriod)||!order.customerName||this.isBlockedSlot(order.customerName))continue;
            if(recent.length===3 && compare(order,recent[2])>=0)continue;
            const at=recent.findIndex(other=>compare(order,other)<0);
            recent.splice(at<0?recent.length:at,0,order);
            if(recent.length>3)recent.pop();
          }
          return recent;
        },
        todayOrders() {
          const todayStr = this.operatingToday;
          return this.accountingOrders
            .filter(o => this.isOrderActive(o) && o.date === todayStr && o.customerName && !this.isBlockedSlot(o.customerName))
            .sort((a, b) => String(a.id).localeCompare(String(b.id)));
        },
        nextTodayOrder() {
          return this.todayOrders.find(o => !this.isCorrectionSlip(o) && o.paymentMethod !== '儲值進帳') || this.todayOrders[0] || null;
        },
        todayExpenses() {
          const todayStr = this.operatingToday;
          return this.expenses
            .filter(e => e.date === todayStr)
            .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
        },
        selectedCloseoutDateLabel() {
          const date = this.closeoutDate || new Date().toLocaleDateString('sv-SE');
          const [, month, day] = String(date).split('-');
          return month && day ? `${Number(month)}/${Number(day)} ${this.getWeekday(date)}` : date;
        },
        selectedCloseoutOrders() {
          const date = this.closeoutDate || new Date().toLocaleDateString('sv-SE');
          return this.accountingOrders
            .filter(o => this.isOrderActive(o) && o.date === date && o.customerName && !this.isBlockedSlot(o.customerName))
            .sort((a, b) => String(a.id).localeCompare(String(b.id)));
        },
        selectedCloseoutExpenses() {
          const date = this.closeoutDate || new Date().toLocaleDateString('sv-SE');
          return this.expenses
            .filter(e => e.date === date)
            .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
        },
        selectedCloseout() {
          return this.calculateCloseoutForDate(
            this.closeoutDate || new Date().toLocaleDateString('sv-SE'),
            this.closeoutOpeningCash
          );
        },
        todayCloseout() {
          return this.calculateCloseoutForDate(this.operatingToday,null,this.reportDayIndex);
        },
        todayCloseoutDifference() {
          if (this.closeoutCashCount === null || this.closeoutCashCount === '') return null;
          return Number(this.closeoutCashCount) - this.selectedCloseout.expectedCash;
        },
        todayCloseoutRecord() {
          return this.closeoutRecords[this.operatingToday] || null;
        },
        selectedCloseoutRecord() {
          return this.closeoutRecords[this.closeoutDate || new Date().toLocaleDateString('sv-SE')] || null;
        },
        operationalAnomalySummary() {
          const all = this.collectOperationalIssues();
          const items = all.slice(0, 6);
          const total = all.length;
          const blockers = all.filter(item => item.severity === 'error').length;
          return { items, total, blockers };
        },
        pendingActionSummary() {
          return { anomalyItems: this.collectOperationalIssues().slice(0, 8) };
        },
        homeAttentionRows() {
          const rows = [];
          const seen = new Set();
          const add = (item = {}) => {
            const title = String(item.title || item.message || '').trim();
            const message = String(item.message || title || '').trim();
            if (!title && !message) return;
            const key = item.key || item.code || `${title}:${message}`;
            if (seen.has(key)) return;
            seen.add(key);
            rows.push({
              ...item,
              severity: item.severity === 'error' ? 'error' : 'warning',
              priority: Number(item.priority) || 0,
              key,
              title,
              message,
              action: item.action || 'anomaly',
              actionLabel: item.actionLabel || '處理'
            });
          };

          if (this.calendarSyncProblem) {
            add({
              key: `sync-error:${this.syncError.at || this.syncError.title}`,
              severity: 'error',
              priority: 95,
              title: this.syncError.title || '同步失敗',
              message: this.syncError.message || 'Google Calendar 同步失敗，本機資料未受影響。',
              action: 'retry_sync',
              actionLabel: '重試'
            });
          }

          if (this.cloudStatus === 'error' || this.cloudStatus === 'conflict') {
            add({
              key: `cloud-status:${this.cloudStatus}`,
              severity: this.cloudStatus === 'error' ? 'error' : 'warning',
              priority: 90,
              title: this.cloudStatus === 'error' ? '雲端同步失敗' : '雲端資料衝突',
              message: this.cloudMessage || '請到資料安全中心確認雲端狀態。',
              action: 'safety',
              actionLabel: '安全頁'
            });
          }
          if (this.cloudPullIssue && !this.cloudConflict && !this.cloudReceiveReview && this.cloudStatus !== 'error') {
            add({ key: 'cloud-pull-blocked', severity: 'error', priority: 89, title: '暫時無法接收雲端更新',
              message: this.cloudPullIssue, action: 'safety', actionLabel: '安全頁' });
          }

          if (this.backupStatus === 'error') {
            add({
              key: 'backup-status:error',
              severity: 'error',
              priority: 88,
              title: '雲端備份失敗',
              message: '最近一次雲端備份沒有完成，建議重新建立正式備份。',
              action: 'backup',
              actionLabel: '備份'
            });
          }

          if (['error', 'warning'].includes(this.cloudBackupHealth.status)) {
            add({
              key: `cloud-backup-health:${this.cloudBackupHealth.status}`,
              severity: this.cloudBackupHealth.status === 'error' ? 'error' : 'warning',
              priority: this.cloudBackupHealth.status === 'error' ? 84 : 64,
              title: this.cloudBackupHealth.title,
              message: this.cloudBackupHealth.detail,
              action: 'backup',
              actionLabel: '備份'
            });
          }

          if (this.syncIssueSummary.money) {
            add({
              key: 'sync-money',
              severity: this.syncIssueSummary.errors ? 'error' : 'warning',
              priority: 82,
              title: '金額與付款需確認',
              message: `${this.syncIssueSummary.money} 筆同步資料有金額 0、付款格式或混合付款問題。`,
              action: 'sync',
              actionLabel: '查看',
              filter: 'money'
            });
          }

          if (this.syncIssueSummary.locked) {
            add({
              key: 'sync-locked',
              severity: 'warning',
              priority: 78,
              title: '鎖帳後同步變動',
              message: `${this.syncIssueSummary.locked} 筆行事曆變動碰到已鎖帳月份，需用更正單或沖銷處理。`,
              action: 'sync',
              actionLabel: '查看',
              filter: 'locked'
            });
          }

          if (this.priceMatchWorkbenchRows.length) {
            add({
              key: 'price-match-workbench',
              severity: 'warning',
              priority: 76,
              title: '價目表未匹配',
              message: `${this.priceMatchWorkbenchRows.length} 個行事曆服務名稱尚未加入價目表，會影響同步計價與時間產值。`,
              action: 'pricing',
              actionLabel: '處理',
              filter: 'pricing'
            });
          }

          if (this.syncIssueSummary.backup) {
            add({
              key: 'sync-backup',
              severity: this.cloudBackupHealth.status === 'error' ? 'error' : 'warning',
              priority: 74,
              title: '備份狀態需確認',
              message: `${this.syncIssueSummary.backup} 筆備份健康提醒，請到安全頁確認正式備份。`,
              action: 'backup',
              actionLabel: '備份'
            });
          }

          this.pendingActionSummary.anomalyItems.filter(item => item.tab !== 'closeout').forEach(item => {
            add({
              ...item,
              key: `operation:${item.code || item.message}`,
              title: item.severity === 'error' ? '帳務資料需修正' : '帳務資料需確認',
              message: item.message,
              priority: item.severity === 'error' ? 72 : 52,
              action: 'anomaly',
              actionLabel: '前往',
              issue: item
            });
          });

          const order = { error: 0, warning: 1 };
          return rows.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9) || b.priority - a.priority);
        },
        homeAttentionSummary() {
          const total = this.homeAttentionRows.length;
          const errors = this.homeAttentionRows.filter(item => item.severity === 'error').length;
          const warnings = total - errors;
          return {
            total,
            errors,
            warnings,
            remaining: Math.max(0, total - 4),
            title: errors ? `${errors} 個錯誤` : `${warnings} 個提醒`
          };
        },

        // KPI Calculations（排除儲值進帳，避免業績虛高）
        kpis() {
          // 更正單影響營收分子，但不增加服務人次分母；與正式月結口徑一致。
          return MomoCore.calculatePeriodKpis(this.periodOrders, this.periodExpenses);
        },

        // Reconciliation
        paymentReconciliation() {
          const dict = { '現金': 0, '轉帳': 0, '儲值扣款': 0, '儲值進帳': 0 };
          dict['其他'] = 0; // 舊版付款方式（LinePay、轉帳）歸類於此
          this.periodOrders.forEach(o => {
            if (o.paymentMethod === '現金＋儲值扣款') {
              dict['現金'] += this.getMixedCashAmount(o);
              dict['儲值扣款'] += this.getMixedPrepaidAmount(o);
            } else {
              const method = dict[o.paymentMethod] !== undefined ? o.paymentMethod : '其他';
              dict[method] += (Number(o.amount) || 0);
            }
          });
          // 金額為 0 的「其他」不顯示
          if (!dict['其他']) delete dict['其他'];
          return dict;
        },

        // Sales Trend Computations（排除儲值進帳，與 KPI 一致）
        salesTrendData() {
          if (this.selectedMonth === 'All') {
            // Annual trend by month
            return Array.from({ length: 12 }, (_, i) => {
              const mStr = String(i + 1).padStart(2, '0');
              const total = this.accountingOrders
                .filter(o => {
                  const [y, m] = o.date.split('-');
                  const notBlocked = o.customerName && !this.isBlockedSlot(o.customerName);
                  return this.isOrderActive(o) && y === this.selectedYear && m === mStr && notBlocked && o.paymentMethod !== '儲值進帳';
                })
                .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
              return { label: `${i + 1}月`, total, key: i + 1 };
            });
          } else {
            // Monthly trend by day
            const year = parseInt(this.selectedYear);
            const month = parseInt(this.selectedMonth);
            const daysInMonth = new Date(year, month, 0).getDate();

            return Array.from({ length: daysInMonth }, (_, i) => {
              const dayStr = `${this.selectedYear}-${this.selectedMonth}-${String(i + 1).padStart(2, '0')}`;
              const total = this.accountingOrders
                .filter(o => this.isOrderActive(o) && o.date === dayStr && o.customerName && !this.isBlockedSlot(o.customerName) && o.paymentMethod !== '儲值進帳')
                .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
              return { label: `${i + 1}日`, total, key: i + 1 };
            });
          }
        },
        trendChartPath() {
          const data = this.salesTrendData;
          if (data.length === 0) return { path: '', fillPath: '', points: [] };

          const maxVal = Math.max(...data.map(d => d.total), 1000);
          const width = 600;
          const height = 120;
          const padding = 15;

          // 只有 1 筆資料時，畫在中央，避免除以零
          const points = data.map((d, i) => {
            const x = data.length === 1
              ? width / 2
              : padding + (i / (data.length - 1)) * (width - padding * 2);
            const y = height - padding - (d.total / maxVal) * (height - padding * 2);
            return { x, y, label: d.label, total: d.total, key: d.key };
          });

          // Generate smooth curve path
          let path = `M ${points[0].x} ${points[0].y}`;
          for (let i = 0; i < points.length - 1; i++) {
            const p0 = points[i];
            const p1 = points[i+1];
            const cpX1 = p0.x + (p1.x - p0.x) / 3;
            const cpY1 = p0.y;
            const cpX2 = p0.x + 2 * (p1.x - p0.x) / 3;
            const cpY2 = p1.y;
            path += ` C ${cpX1} ${cpY1}, ${cpX2} ${cpY2}, ${p1.x} ${p1.y}`;
          }

          const firstPoint = points[0];
          const lastPoint = points[points.length - 1];
          const fillPath = `${path} L ${lastPoint.x} ${height - padding} L ${firstPoint.x} ${height - padding} Z`;

          return { path, fillPath, points, maxVal };
        },

        // 業績明細頂部摘要
        ordersSummary() {
          const serviceOrders = this.periodOrders.filter(o => o.paymentMethod !== '儲值進帳');
          const total = serviceOrders.reduce((s, o) => s + (Number(o.amount) || 0), 0);
          const countableOrders = serviceOrders.filter(o => !this.isCorrectionSlip(o));
          const count = countableOrders.length;
          const avgBase = countableOrders.reduce((s, o) => s + (Number(o.amount) || 0), 0);
          const avg = count > 0 ? Math.round(avgBase / count) : 0;
          // 最高單日
          const dayMap = {};
          countableOrders.forEach(o => {
            dayMap[o.date] = (dayMap[o.date] || 0) + (Number(o.amount) || 0);
          });
          const best = Object.entries(dayMap).sort((a, b) => b[1] - a[1])[0];
          return {
            total, count, avg,
            bestDayTotal: best ? best[1] : 0,
            bestDayDate:  best ? best[0].slice(5).replace('-', '/') : '-'
          };
        },
        // 最高單日業績（供熱力圖計算）
        maxDayTotal() {
          if (!this.groupedOrders.length) return 1;
          return Math.max(...this.groupedOrders.map(g => g.dayTotal), 1);
        },

        // 服務類別收入佔比
        categoryBreakdown() {
          const cats = { '剪髮': 0, '燙髮': 0, '染髮': 0, '洗護其他': 0, '更正': 0 };
          this.periodOrders
            .filter(o => o.paymentMethod !== '儲值進帳')
            .forEach(o => {
              const cat = this.isCorrectionSlip(o) ? '更正' : (o.category || this.classifyCategory(o.serviceName));
              if (cats[cat] !== undefined) cats[cat] += Number(o.amount) || 0;
              else cats['洗護其他'] += Number(o.amount) || 0;
            });
          return cats;
        },
        donutChartData() {
          const cats = this.categoryBreakdown;
          const total = Object.values(cats).reduce((s, v) => s + v, 0);
          const r = 55;
          const circumference = 2 * Math.PI * r;

          const meta = {
            '剪髮':    { color: '#FF2D55' },
            '燙髮':    { color: '#32ADE6' },
            '染髮':    { color: '#AF52DE' },
            '洗護其他': { color: '#34C759' },
            '更正': { color: '#FF9F0A' }
          };

          let cumulative = 0;
          const allSegments = Object.entries(cats).map(([cat, amount]) => {
            const ratio = total > 0 ? amount / total : 0;
            const percentage = Math.round(ratio * 100);
            return { cat, amount, ratio, percentage, ...meta[cat] };
          });

          const segments = allSegments
            .filter(s => s.amount > 0)
            .map(s => {
              const length = s.ratio * circumference;
              const offset = circumference - cumulative;
              cumulative += length;
              return { ...s, length, offset };
            });

          return { segments, allSegments, total, circumference };
        },

        // Expenses Total
        totalExpenses() {
          return this.periodExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
        },

        // Top 4 Customers in Filtered Period（排除儲值進帳）
        topCustomers() {
          const map = {};
          this.periodOrders.forEach(o => {
            if (o.paymentMethod === '儲值進帳') return;
            const group = this.customerDisplayGroup(o.customerId, o.customerName);
            if (!group) return;
            const customerId = group.id;
            const name = group.name;
            if (!map[customerId]) {
              map[customerId] = { id: customerId, name, gender: o.gender, totalSpent: 0, count: 0 };
            }
            map[customerId].totalSpent += (Number(o.amount) || 0);
            if (!this.isCorrectionSlip(o)) map[customerId].count += 1;
          });

          return Object.values(map)
            .sort((a, b) => b.totalSpent - a.totalSpent)
            .slice(0, 4);
        },

        // Hour yield analysis based on the selected period, not the orders-page search/filter state.
        serviceYieldRows() {
          return this.buildServiceYieldRows(this.periodOrders.filter(o => o.paymentMethod !== '儲值進帳' && !this.isCorrectionSlip(o)));
        },
        // Top 5 for overview.
        serviceYieldAnalysis() {
          return this.serviceYieldRows.filter(item => item.timedCount > 0).slice(0, 5);
        },
        yieldSummary() {
          const serviceOrders = this.periodOrders.filter(o => o.paymentMethod !== '儲值進帳' && !this.isCorrectionSlip(o));
          return this.buildYieldSummary(this.serviceYieldRows, serviceOrders);
        },
        reportYieldSortOptions() {
          return [
            { value: 'yield_desc', label: '時薪排行', field: 'yieldPerHour', prefix: 'NT$ ', unit: ' / 時' },
            { value: 'amount_desc', label: '營收排行', field: 'totalAmount', prefix: 'NT$ ', unit: '' },
            { value: 'count_desc', label: '筆數排行', field: 'count', prefix: '', unit: ' 筆' },
            { value: 'duration_desc', label: '平均工時', field: 'averageMinutes', prefix: '', unit: ' 分' },
            { value: 'coverage_desc', label: '實際工時記錄率', field: 'actualCoverage', prefix: '', unit: '%' }
          ];
        },
        yieldMetric() {
          return this.reportYieldSortOptions.find(option => option.value === this.reportYieldSort) || this.reportYieldSortOptions[0];
        },
        reportYieldMinCountOptions() {
          return [
            { value: 1, label: '全部可計算服務' },
            { value: 2, label: '至少 2 筆有工時' },
            { value: 3, label: '至少 3 筆有工時' },
            { value: 5, label: '至少 5 筆有工時' }
          ];
        },
        annualNavigation(){return this.activeTab==='report' && this.reportViewMode==='annual';},
        yieldPeriod(){return this.selectedMonth==='All' ? this.selectedYear : this.selectedYear+'-'+this.selectedMonth;},
        reportAnnualServiceOrders() {
          return this.accountingOrders.filter(order => {
            if (!order?.date || !String(order.date).startsWith(`${this.yieldPeriod}-`)) return false;
            return this.isOrderActive(order)
              && !this.isCorrectionSlip(order)
              && order.customerName
              && !this.isBlockedSlot(order.customerName)
              && order.paymentMethod !== '儲值進帳';
          });
        },
        reportAnnualServiceYieldRows() {
          return this.buildServiceYieldRows(this.reportAnnualServiceOrders);
        },
        reportAnnualYieldSummary() {
          return this.buildYieldSummary(this.reportAnnualServiceYieldRows, this.reportAnnualServiceOrders);
        },
        reportServiceYieldRows() {
          const minCount = Math.max(1, Number(this.reportYieldMinCount) || 1);
          const rows = this.reportAnnualServiceYieldRows
            .filter(item => item.timedCount >= minCount)
            .map(item => ({ ...item }));
          const sorters = {
            yield_desc: (a, b) => b.yieldPerHour - a.yieldPerHour || b.totalAmount - a.totalAmount,
            amount_desc: (a, b) => b.totalAmount - a.totalAmount || b.yieldPerHour - a.yieldPerHour,
            count_desc: (a, b) => b.count - a.count || b.totalAmount - a.totalAmount,
            duration_desc: (a, b) => b.averageMinutes - a.averageMinutes || b.totalAmount - a.totalAmount,
            coverage_desc: (a, b) => b.actualCoverage - a.actualCoverage || b.count - a.count
          };
          const { field, prefix, unit } = this.yieldMetric;
          const maximum = rows.reduce((max, row) => Math.max(max, row[field]), 0);
          for (const row of rows) {
            row.rankText = prefix + this.formatNumber(row[field]) + unit;
            row.rankWidth = maximum > 0 ? Math.max(0, row[field]) / maximum * 100 : 0;
          }
          return rows.sort(sorters[this.reportYieldSort] || sorters.yield_desc);
        },
        crmFilters() {
          return [
            { value: 'all', label: '全部顧客' },
            { value:'first', label:'初次來店' }, { value:'returned', label:'二訪' },
            { value: 'stable', label: '穩定回流' },
            { value: 'upcoming', label: '快到週期' },
            { value: 'overdue', label: '超過週期' },
            { value: 'inactive', label: '90天未回' },
            { value: 'dormant', label: '180天沉睡' },
            { value: 'prepaidDormant', label: '儲值久未來' },
            { value: 'observationHigh', label: '優先觀察' },
            { value: 'observationAttention', label: '需要留意' },
            { value: 'spendDown', label: '客單下降' },
            { value: 'paceSlower', label: '到店變慢' },
            { value: 'vip', label: '高價值/VIP' },
            { value: 'prepaid', label: '有儲值餘額' },
            { value: 'needsTopup', label: '餘額偏低' },
            { value: 'noFormula', label: '未建配方' }
          ];
        },
        crmPrimaryFilters() {
          const shortLabels = {
            all: '全部',
            first:'初次', returned:'二訪',
            stable: '穩定'
          };
          return this.crmFilters
            .filter(filter => Object.prototype.hasOwnProperty.call(shortLabels, filter.value))
            .map(filter => ({ ...filter, shortLabel: shortLabels[filter.value] }));
        },
        crmSecondaryFilters() {
          const primaryValues = new Set(this.crmPrimaryFilters.map(filter => filter.value));
          return this.crmFilters.filter(filter => !primaryValues.has(filter.value));
        },
        crmSecondaryFilterActive() {
          return this.crmSecondaryFilters.some(filter => filter.value === this.crmFilterMode);
        },
        crmSecondaryFilterLabel() {
          return this.crmSecondaryFilters.find(filter => filter.value === this.crmFilterMode)?.label || '';
        },

        crmStats() {
          const list = this.crmList;
          return {
            totalCustomers: list.length,
            totalVisits: list.reduce((sum, c) => sum + c.count, 0),
            totalSpent: list.reduce((sum, c) => sum + c.totalSpent, 0),
            prepaidLiability: this.activeCustomers.reduce((sum, customer) =>
              sum + Math.max(0, this.prepaidTotalsByCustomer[customer.id]?.balance || 0), 0),
            inactiveCustomers: list.filter(c => c.daysSinceLastVisit >= 90 && c.daysSinceLastVisit > c.revisitDays).length,
            lowPrepaidCustomers: list.filter(c => c.prepaidLow).length,
            formulaCount: list.filter(c => c.hasFormula || c.hasStructuredFormula).length,
            negativeBalanceCount: list.filter(c => c.prepaidBalance < 0).length
          };
        },
        customerOperationKpis() {
          const rows = this.accountingOrders
            .filter(order => order?.customerName
              && !this.isBlockedSlot(order.customerName))
            .map(order => ({
              ...order,
              customerId: this.customerDisplayGroup(order.customerId, order.customerName)?.id || null
            }))
            .filter(order => order.customerId);
          return MomoCore.calculateCustomerOperationKpis(
            rows,
            this.operatingToday
          );
        },
        customerOperationKpiCards() {
          const kpis = this.customerOperationKpis;
          const percentText = value => value === null ? '—' : `${value}%`;
          return [
            {
              key: 'repeat_visitors',
              label: '再次來店人數',
              value: `${this.formatNumber(kpis.repeatVisitors.total)} 位`,
              detail: `累計來店至少 2 天 · 近 ${kpis.returnWindowDays} 天有來 ${kpis.repeatVisitors.current} 位`,
              definition: '歷來至少有兩個不同來店日，同一天做多項服務只算一天。',
              tone: 'sky'
            },
            {
              key: 'return_rate',
              label: '跨期回流率',
              value: percentText(kpis.returnRate.value),
              detail: kpis.returnRate.denominator
                ? `前期 ${kpis.returnRate.denominator} 位中，本期回來 ${kpis.returnRate.numerator} 位`
                : '前期無來店顧客，無法比較',
              definition: `前期（${kpis.previousStart} 至 ${kpis.previousEnd}）來過的顧客中，本期再次來店的比例。`,
              tone: 'emerald'
            },
            {
              key: 'return_revenue',
              label: '舊客貢獻營收',
              value: `NT$ ${this.formatNumber(kpis.returnRevenue.value)}`,
              detail: `本期 ${kpis.returnRevenue.customerCount} 位舊客` + (kpis.returnRevenue.share === null ? '' : ` · 營收占比 ${percentText(kpis.returnRevenue.share)}`),
              definition: `${kpis.currentStart} 前已有服務紀錄的顧客，在本期貢獻的服務營收。本期才首次來店者，即使再訪也不列入。`,
              tone: 'violet'
            },
            {
              key: 'fixed_customer_rate',
              label: '固定客比例',
              value: percentText(kpis.fixedCustomerRate.value),
              detail: `近 ${kpis.fixedWindowDays} 天來店至少 ${kpis.fixedVisitCount} 天 · ${kpis.fixedCustomerRate.numerator} 位`,
              definition: `近 ${kpis.fixedWindowDays} 天至少 ${kpis.fixedVisitCount} 個不同到店日`,
              tone: 'sky'
            },
            {
              key: 'dormant_rate',
              label: '沉睡率',
              value: percentText(kpis.dormantRate.value),
              detail: `已滿 ${kpis.dormantDays} 天未到店 · ${kpis.dormantRate.numerator} 位`,
              definition: `有服務紀錄且最後到店已滿 ${kpis.dormantDays} 天`,
              tone: 'amber'
            }
          ];
        },
        customerOperationKpiPeriodLabel() {
          const kpis = this.customerOperationKpis;
          const short = value => String(value || '').replace(/-/g, '/');
          return `本期 ${kpis.returnWindowDays} 天 · ${short(kpis.currentStart)}–${short(kpis.asOf)}`;
        },
        crmReturnSegments() {
          const list = this.crmList;
          const count = key => list.filter(c => c.returnGroup === key).length;
          return [
            ...[['first','初次來店'],['returned','二訪']].map(([key,label])=>({key,label,filter:key,count:count(key),tone:'info',detail:key==='first'?'首次到店':'已來店兩天'})),
            { key: 'stable', filter: 'stable', label: '穩定回流', count: count('stable'), tone: 'ok', detail: '仍在常見週期內' },
            { key: 'upcoming', filter: 'upcoming', label: '快到週期', count: count('upcoming'), tone: 'info', detail: '接近常見整理週期' },
            { key: 'overdue', filter: 'overdue', label: '超過週期', count: count('overdue'), tone: 'warn', detail: '已超過服務週期' },
            { key: 'inactive', filter: 'inactive', label: '90天未回', count: count('inactive'), tone: 'warn', detail: '觀察回流變慢' },
            { key: 'dormant', filter: 'dormant', label: '180天沉睡', count: count('dormant'), tone: 'risk', detail: '長期未再消費' },
            { key: 'prepaidDormant', filter: 'prepaidDormant', label: '儲值久未來', count: list.filter(c => c.prepaidDormant).length, tone: 'risk', detail: '仍有餘額但久未來' }
          ];
        },
        crmReturnMatrix() {
          const list = this.crmList.filter(c => c.count > 0 && (!['stable','upcoming','first','returned'].includes(c.returnGroup) || c.visitCount>=3));
          const active = customer => ['stable','upcoming'].includes(customer.returnGroup);
          const matrix = [
            {
              key: 'core',
              label: '核心穩定客',
              detail: '高價值且仍穩定回流',
              filter: 'coreStable',
              tone: 'ok',
              customers: list.filter(c => c.valueTier === 'high' && active(c))
            },
            {
              key: 'attention',
              label: '高價值久未來',
              detail: '值得留意的高價值顧客',
              filter: 'highValueAtRisk',
              tone: 'risk',
              customers: list.filter(c => c.valueTier === 'high' && !active(c))
            },
            {
              key: 'regular',
              label: '一般固定客',
              detail: '穩定但消費規模較小',
              filter: 'regularStable',
              tone: 'info',
              customers: list.filter(c => c.valueTier !== 'high' && active(c))
            },
            {
              key: 'natural',
              label: '自然流失觀察',
              detail: '低頻或低消費且久未來',
              filter: 'naturalChurn',
              tone: 'neutral',
              customers: list.filter(c => c.valueTier !== 'high' && !active(c))
            }
          ];
          return matrix.map(item => ({
            ...item,
            count: item.customers.length,
            topNames: item.customers.slice(0, 3).map(c => c.name)
          }));
        },
        crmReturnCycleCards() {
          const definitions = [
            { key: 'cut', label: '剪髮', days: 45 },
            { key: 'color', label: '染髮', days: 60 },
            { key: 'care', label: '護髮／頭皮', days: 45 },
            { key: 'perm', label: '燙髮', days: 120 },
            { key: 'other', label: '其他服務', days: 60 }
          ];
          return definitions.map(definition => {
            const rows = this.crmList
              .map(customer => customer.serviceObservations.find(row => row.key === definition.key))
              .filter(Boolean);
            return {
              ...definition,
              customers: rows.length,
              upcoming: rows.filter(row => row.group === 'upcoming').length,
              overdue: rows.filter(row => ['overdue', 'dormant'].includes(row.group)).length
            };
          });
        },

        crmObservationStats() {
          const list = this.crmList.filter(customer => customer.count > 0);
          return {
            high: list.filter(customer => customer.observationLevel === 'high').length,
            attention: list.filter(customer => customer.observationLevel === 'attention').length,
            watch: list.filter(customer => customer.observationLevel === 'watch').length,
            spendDown: list.filter(customer => customer.spendTrend.direction === 'down').length,
            paceSlower: list.filter(customer => customer.visitPaceTrend.direction === 'slower').length,
            observed: list.filter(customer => customer.observationLevel !== 'normal').length,
            eligible: list.length
          };
        },

        crmObservationLeaders() {
          return this.crmList
            .filter(customer => customer.count > 0 && customer.observationLevel !== 'normal')
            .sort((a, b) => b.observation.levelRank - a.observation.levelRank
              || b.observationScore - a.observationScore
              || b.totalSpent - a.totalSpent)
            .slice(0, 5);
        },

        crmActionRecent() {
          return this.crmList
            .filter(c => c.lastDate)
            .sort((a, b) => b.lastDate.localeCompare(a.lastDate))
            .slice(0, 3);
        },

        crmCurrentCustomer() {
          if (this.activeTab !== 'crm' || this.crmViewMode !== 'customers' || !this.expandedCrmCustomerName) return null;
          return this.visibleCrmList.find(row => row.id === this.expandedCrmCustomerName) || null;
        },
        crmCurrentDirty() {
          const cust=this.crmCurrentCustomer;
          return !!(cust && this.crmEditDrafts[cust.profileId] && this.crmDraftHasChanges(cust));
        },
        expandedCrmDetails() {
          const cust = this.crmCurrentCustomer;
          return cust ? this.buildCrmCustomerDetails(cust) : null;
        },

        // CRM Aggregation & Grid
        crmList() {
          const map = {};
          const today = Date.parse(this.operatingToday);

          this.customerTitleGroups.groups.forEach(group => {
            const chosen = this.crmProfileByTitleGroup[group.id];
            const profileId = group.members.includes(chosen) ? chosen
              : group.members.find(id => this.prepaidTotalsByCustomer[id])
              || group.members.find(id => this.crmNotes[id]?.trim() || Object.keys(this.crmFormulas[id] || {}).length)
              || group.id;
            map[group.id] = {
              id: group.id,
              name: group.name,
              profileId,
              profileIds: group.members,
              gender: this.rawCustomerMap[profileId]?.gender || '女',
              count: 0,
              totalSpent: 0,
              lastDate: '',
              firstDate: '',
              serviceMap: {},
              serviceAmountMap: {},
              serviceLastDateMap: {},
              serviceActualMinutesMap: {},
              serviceStandardMinutesMap: {},
              serviceEffectiveMinutesMap: {},
              serviceTimedAmountMap: {},
              serviceActualCountMap: {},
              serviceStandardCountMap: {},
              actualMinutesTotal: 0,
              actualMinutesCount: 0,
              standardMinutesTotal: 0,
              standardMinutesCount: 0,
              effectiveMinutesTotal: 0,
              effectiveMinutesCount: 0,
              timedAmountTotal: 0,
              visitDates:new Set(),
              recentOrders: []
            };
          });

          // CRM 的消費歷程按稱號呈現；原始顧客 ID 仍為儲值及配方帳戶的主鍵。
          this.accountingOrders.forEach(o => {
            if (!this.isOrderActive(o)) return;
            if (!o.customerName || this.isBlockedSlot(o.customerName)) return;
            const group = this.customerDisplayGroup(o.customerId, o.customerName);
            const record = group && map[group.id];
            if (!record) return;

            if (o.paymentMethod !== '儲值進帳') {
              const amount = Number(o.amount) || 0;
              const serviceName = o.serviceName || '未填服務';
              const standardMinutes = this.getServiceMinutes(serviceName);
              const actualMinutes = this.getOrderActualMinutes(o);
              const effective = MomoCore.resolveEffectiveMinutes(actualMinutes, standardMinutes);
              const basisMinutes = effective.effectiveMinutes;
              const correctionSlip = this.isCorrectionSlip(o);
              record.totalSpent += amount;
              if (!correctionSlip) {
                if (!record.lastDate || o.date > record.lastDate) record.lastDate = o.date;
                if (!record.firstDate || o.date < record.firstDate) record.firstDate = o.date;
                record.count += 1;
                record.visitDates.add(o.date);
                record.serviceMap[serviceName] = (record.serviceMap[serviceName] || 0) + 1;
                record.serviceAmountMap[serviceName] = (record.serviceAmountMap[serviceName] || 0) + amount;
                if (!record.serviceLastDateMap[serviceName] || o.date > record.serviceLastDateMap[serviceName]) {
                  record.serviceLastDateMap[serviceName] = o.date;
                }
                if (standardMinutes) {
                  record.standardMinutesTotal += standardMinutes;
                  record.standardMinutesCount += 1;
                  record.serviceStandardMinutesMap[serviceName] = (record.serviceStandardMinutesMap[serviceName] || 0) + standardMinutes;
                }
                if (actualMinutes) {
                  record.actualMinutesTotal += actualMinutes;
                  record.actualMinutesCount += 1;
                  record.serviceActualMinutesMap[serviceName] = (record.serviceActualMinutesMap[serviceName] || 0) + actualMinutes;
                }
                if (basisMinutes) {
                  record.effectiveMinutesTotal += basisMinutes;
                  record.effectiveMinutesCount += 1;
                  record.timedAmountTotal += amount;
                  record.serviceEffectiveMinutesMap[serviceName] = (record.serviceEffectiveMinutesMap[serviceName] || 0) + basisMinutes;
                  record.serviceTimedAmountMap[serviceName] = (record.serviceTimedAmountMap[serviceName] || 0) + amount;
                  const countMap = effective.source === 'actual' ? record.serviceActualCountMap : record.serviceStandardCountMap;
                  countMap[serviceName] = (countMap[serviceName] || 0) + 1;
                }
                const recentOrder = {
                  id: o.id,
                  date: o.date,
                  serviceName,
                  amount,
                  paymentMethod: o.paymentMethod,
                  standardMinutes,
                  actualMinutes,
                  basisMinutes,
                  timeSource: effective.source,
                  correctionSlip: false
                };
                record.recentOrders.push(recentOrder);
                record.recentOrders.sort((a, b) => String(b.date).localeCompare(String(a.date))
                  || String(b.id).localeCompare(String(a.id)));
                if (record.recentOrders.length > 8) record.recentOrders.length = 8;
              }
            }
          });

          const ranked = Object.values(map).sort((a, b) => b.totalSpent - a.totalSpent);

          return ranked.map((cust, index) => {
            const prepaidTotals = this.prepaidTotalsByCustomer[cust.profileId] || { balance: 0, prepaidIn: 0, prepaidOut: 0 };
            const prepaidBalance = prepaidTotals.balance;
            const recentOrders = cust.recentOrders;
            const primaryService = Object.entries(cust.serviceMap).sort((a, b) => b[1] - a[1])[0]?.[0] || '尚無服務';
            const lastService = recentOrders[0]?.serviceName || '';
            const avgTicket = cust.count > 0 ? Math.round(cust.totalSpent / cust.count) : 0;
            const lastDateObj = cust.lastDate ? Date.parse(cust.lastDate) : today;
            const daysSinceLastVisit = Math.max(0, Math.floor((today - lastDateObj) / 86400000));
            const hasFormula = !!this.crmNotes[cust.profileId]?.trim();
            const formula = this.crmFormulas[cust.profileId] || {};
            const hasStructuredFormula = ['color', 'perm', 'hair', 'preference', 'caution']
              .some(key => typeof formula[key] === 'string' && formula[key].trim());
            // 以最近一次到店為準，同日拆成多筆時取較長週期，避免隨機單號影響判斷。
            const autoRevisitDays = Object.keys(cust.serviceLastDateMap)
              .filter(name => cust.serviceLastDateMap[name] === cust.lastDate)
              .reduce((days,name) => Math.max(days,this.getCustomerReturnCycleDays(name)),0) || 60;
            const customDays = Number(formula.followupDays);
            const revisitDays = Number.isSafeInteger(customDays) && customDays > 0 ? customDays : autoRevisitDays;
            const returnDueDate = cust.lastDate ? this.addDaysToDate(cust.lastDate, revisitDays) : '';
            const tags = Array.isArray(formula.tags) ? formula.tags.filter(Boolean) : [];
            const contact = formula.contact || '';
            const prepaidUsedPercent = prepaidTotals.prepaidIn > 0
              ? Math.min(100, Math.round((prepaidTotals.prepaidOut / prepaidTotals.prepaidIn) * 100))
              : 0;
            const lowPrepaidThreshold = Math.max(500, Math.round((avgTicket || 0) * 0.5));
            const prepaidLow = prepaidTotals.prepaidIn > 0 && prepaidBalance <= lowPrepaidThreshold;
            const prepaidDormant = prepaidBalance > 0 && daysSinceLastVisit >= 90 && daysSinceLastVisit > revisitDays;
            const formulaSummary = this.compactFormulaSummary(formula, this.crmNotes[cust.profileId]);
            const valueTier = (cust.totalSpent >= 8000 || cust.count >= 5 || avgTicket >= 2500) ? 'high' : cust.count >= 3 ? 'regular' : 'light';
            const valueTierLabel = valueTier === 'high' ? '高價值' : valueTier === 'regular' ? '固定觀察' : '低頻';
            const actualTimeCoverage = cust.count > 0 ? Math.round((cust.actualMinutesCount / cust.count) * 100) : 0;
            const fallbackTimeCount = Math.max(0, cust.effectiveMinutesCount - cust.actualMinutesCount);
            const effectiveTimeCoverage = cust.count > 0
              ? Math.round((cust.effectiveMinutesCount / cust.count) * 100)
              : 0;
            const workMinutes = cust.effectiveMinutesTotal;
            const workHourYield = workMinutes ? Math.round(cust.timedAmountTotal / (workMinutes / 60)) : 0;
            const workTimeLabel = workMinutes ? this.formatMinutesCompact(workMinutes) : '未設定';
            const workTimeBasis = cust.actualMinutesCount && fallbackTimeCount
              ? '混合工時'
              : cust.actualMinutesCount
                ? (cust.actualMinutesCount === cust.count ? '實際工時' : '部分實際工時')
                : fallbackTimeCount
                  ? (fallbackTimeCount === cust.count ? '標準工時' : '部分標準工時')
                  : '無工時';
            const serviceObservations = MomoCore.buildCrmServiceObservations(
              Object.keys(cust.serviceMap).map(serviceName => ({
                serviceName,
                date: cust.serviceLastDateMap[serviceName],
                count: cust.serviceMap[serviceName],
                totalAmount: cust.serviceAmountMap[serviceName]
              })),
              this.operatingToday, customDays
            );
            const spendTrend = MomoCore.calculateCrmSpendTrend(recentOrders);
            const visitPaceTrend = MomoCore.calculateCrmVisitPaceTrend(recentOrders);
            const returnStatus = this.getCustomerReturnStatus({
              count: cust.visitDates.size,
              daysSinceLastVisit,
              revisitDays,
              prepaidDormant,
              prepaidBalance,
              valueTier
            });
            const observation = MomoCore.buildCrmObservationProfile({
              returnGroup: returnStatus.group,
              prepaidBalance,
              prepaidLow,
              prepaidDormant,
              valueTier,
              spendTrend,
              visitPaceTrend,
              serviceObservations
            });

            let statusLabel = returnStatus.label;
            let statusClass = returnStatus.className;
            if (prepaidBalance < 0) {
              statusLabel = '儲值超扣';
              statusClass = 'bg-rose-50 text-rose-600 border-rose-200';
            } else if (prepaidLow && returnStatus.group === 'stable') {
              statusLabel = '餘額偏低';
              statusClass = 'bg-amber-50 text-amber-700 border-amber-200';
            }

            return {
              ...cust,
              visitCount:cust.visitDates.size,
              rank: index,
              prepaidIn: prepaidTotals.prepaidIn,
              prepaidOut: prepaidTotals.prepaidOut,
              prepaidBalance,
              avgTicket,
              primaryService,
              lastService,
              daysSinceLastVisit,
              hasFormula,
              hasStructuredFormula,
              revisitDays,
              autoRevisitDays,
              returnDueDate,
              returnGroup: returnStatus.group,
              returnLabel: returnStatus.label,
              returnReason: returnStatus.reason,
              returnProgress: returnStatus.progress,
              returnUrgency: returnStatus.urgency,
              observation,
              observationLevel: observation.level,
              observationLabel: observation.label,
              observationScore: observation.score,
              observationReasons: observation.reasons,
              observationReason: observation.primaryReason,
              valueTier,
              valueTierLabel,
              tags,
              contact,
              prepaidUsedPercent,
              lowPrepaidThreshold,
              prepaidLow,
              prepaidDormant,
              formulaSummary,
              actualTimeCoverage,
              effectiveTimeCoverage,
              workMinutes,
              workTimeLabel,
              workTimeBasis,
              workHourYield,
              spendTrend,
              visitPaceTrend,
              serviceObservations,
              statusLabel,
              statusClass
            };
          });
        },

        // Filtered CRM List based on search, filters, and sort
        crmDirectoryIndex() {
          // Build text only on a search, not on every filter, sort or keystroke.
          const index = new Map();
          for(const c of this.crmList){
            const profileSearch = c.profileIds.map(id => [
              this.rawCustomerMap[id]?.name, this.shortCustomerId(id),
              this.crmNotes[id], ...Object.values(this.crmFormulas[id] || {})
            ].join(' ')).join(' ');
            const tagText = (c.tags || []).join(' ');
            const haystack = `${c.name} ${c.gender || ''} ${c.primaryService} ${c.lastService} ${tagText} ${profileSearch}`.toLowerCase();
            index.set(c.id, {haystack,title:MomoCore.customerTitleKey(c.name)});
          }
          return index;
        },
        filteredCrmList() {
          const query=this.crmSearchQuery.trim().toLowerCase();
          if(!query)return this.crmSortedDirectory;
          const title=MomoCore.customerTitleKey(query);
          const index=this.crmDirectoryIndex;
          return this.crmSortedDirectory.filter(c=>{
            const row=index.get(c.id);
            return row.haystack.includes(query)||(title&&title===row.title);
          });
        },
        crmSortedDirectory() {
          const list=this.crmList.filter(c=>{
            let filterMatch = true;
            if (this.crmFilterMode === 'vip') filterMatch = c.totalSpent >= 8000 || c.count >= 5;
            if (['first','returned','stable'].includes(this.crmFilterMode)) filterMatch = c.returnGroup === this.crmFilterMode;
            if (this.crmFilterMode === 'upcoming') filterMatch = c.returnGroup === 'upcoming';
            if (this.crmFilterMode === 'overdue') filterMatch = c.returnGroup === 'overdue';
            if (this.crmFilterMode === 'dormant') filterMatch = c.returnGroup === 'dormant';
            if (this.crmFilterMode === 'prepaidDormant') filterMatch = c.prepaidDormant;
            if (this.crmFilterMode === 'observationHigh') filterMatch = c.observationLevel === 'high';
            if (this.crmFilterMode === 'observationAttention') filterMatch = c.observationLevel === 'attention';
            if (this.crmFilterMode === 'spendDown') filterMatch = c.spendTrend.direction === 'down';
            if (this.crmFilterMode === 'paceSlower') filterMatch = c.visitPaceTrend.direction === 'slower';
            if (this.crmFilterMode === 'coreStable') filterMatch = c.visitCount >= 3 && c.valueTier === 'high' && ['stable', 'upcoming'].includes(c.returnGroup);
            if (this.crmFilterMode === 'highValueAtRisk') filterMatch = c.valueTier === 'high' && ['overdue', 'inactive', 'dormant', 'prepaidDormant'].includes(c.returnGroup);
            if (this.crmFilterMode === 'regularStable') filterMatch = c.visitCount >= 3 && c.valueTier !== 'high' && ['stable', 'upcoming'].includes(c.returnGroup);
            if (this.crmFilterMode === 'naturalChurn') filterMatch = c.valueTier !== 'high' && ['overdue', 'inactive', 'dormant', 'prepaidDormant'].includes(c.returnGroup);
            if (this.crmFilterMode === 'prepaid') filterMatch = c.prepaidBalance > 0;
            if (this.crmFilterMode === 'needsTopup') filterMatch = c.prepaidLow;
            if (this.crmFilterMode === 'inactive') filterMatch = c.returnGroup === 'inactive';
            if (this.crmFilterMode === 'noFormula') filterMatch = !c.hasFormula && !c.hasStructuredFormula;

            return filterMatch;
          });

          const sorters = {
            observation: (a, b) => b.observation.levelRank - a.observation.levelRank
              || b.observationScore - a.observationScore
              || b.totalSpent - a.totalSpent,
            lastDate: (a, b) => b.lastDate.localeCompare(a.lastDate),
            totalSpent: (a, b) => b.totalSpent - a.totalSpent,
            prepaidLow: (a, b) => a.prepaidBalance - b.prepaidBalance,
            visits: (a, b) => b.visitCount - a.visitCount || b.lastDate.localeCompare(a.lastDate),
            name: (a, b) => a.name.localeCompare(b.name, 'zh-Hant')
          };
          return list.sort(sorters[this.crmSortMode] || sorters.lastDate);
        },

        visibleCrmList() {
          return this.filteredCrmList.slice(0, this.crmVisibleLimit);
        },

        crmHasMoreCustomers() {
          return this.crmVisibleLimit < this.filteredCrmList.length;
        },

        prepaidLedgerEntries() {
          const balances = {};
          return this.prepaidLedger
            .map((entry, index) => ({ entry, index }))
            .sort((a, b) => String(a.entry.date).localeCompare(String(b.entry.date))
              || String(a.entry.createdAt).localeCompare(String(b.entry.createdAt))
              || a.index - b.index)
            .map(({ entry }) => {
              const signedAmount = Number(entry.signedAmount) || 0;
              const balanceCustomerId = this.resolveMergedCustomerId(entry.customerId);
              balances[balanceCustomerId] = (balances[balanceCustomerId] || 0) + signedAmount;
              const customer = this.customerMap[entry.customerId];
              return {
                ...entry,
                customerName: customer?.name || entry.customerNameSnapshot || '未知顧客',
                type: signedAmount >= 0 ? 'in' : 'out',
                amount: Math.abs(signedAmount),
                balanceAfter: balances[balanceCustomerId]
              };
            })
            .reverse();
        },

        filteredPrepaidLedger() {
          const query = this.prepaidLedgerSearchQuery.trim().toLowerCase();
          return this.prepaidLedgerEntries.filter(entry => {
            const queryMatch = !query || `${entry.customerName} ${entry.serviceName}`.toLowerCase().includes(query);
            const typeMatch = this.prepaidLedgerFilter === 'all' || entry.type === this.prepaidLedgerFilter;
            return queryMatch && typeMatch;
          });
        },

        prepaidLedgerGroups() {
          const groups = {};
          this.filteredPrepaidLedger.forEach(entry => {
            if (!groups[entry.date]) groups[entry.date] = [];
            groups[entry.date].push(entry);
          });
          return Object.entries(groups).map(([date, entries]) => ({ date, entries }));
        },
        crmLedgerWindow(){
          const groups=[];
          let left=this.crmLedgerLimit;
          for(const {date,entries} of this.prepaidLedgerGroups){
            if(left<=0)break;
            groups.push({date,fullCount:entries.length,entries:entries.slice(0,left)});
            left-=entries.length;
          }
          return groups;
        },

        prepaidLedgerSummary() {
          const entries = this.prepaidLedgerEntries;
          const totalIn = Math.max(0, entries.filter(e => e.bucket === 'topup').reduce((sum, e) => sum + (Number(e.signedAmount) || 0), 0));
          const totalOut = Math.max(0, -entries.filter(e => e.bucket === 'debit').reduce((sum, e) => sum + (Number(e.signedAmount) || 0), 0));
          return {
            totalIn,
            totalOut,
            balance: entries.reduce((sum, entry) => sum + (Number(entry.signedAmount) || 0), 0),
            customers: this.crmList.filter(c => c.prepaidIn > 0 || c.prepaidOut > 0).length
          };
        },
        // ── 損益報表（第 6 Tab）──────────────────────────────
        // ── 同比分析 ──────────────────────────────────────────
        lastYearMonthlyData() {
          const lastYear = String(parseInt(this.selectedYear) - 1);
          return Array.from({ length: 12 }, (_, i) => {
            const mStr = String(i + 1).padStart(2, '0');
            const monthOrders = this.accountingOrders.filter(o => {
              const [y, m] = o.date.split('-');
              return y === lastYear && m === mStr
                && this.isOrderActive(o)
                && o.customerName && !this.isBlockedSlot(o.customerName)
                && o.paymentMethod !== '儲值進帳';
            });
            const revenue  = monthOrders.reduce((s, o) => s + (Number(o.amount) || 0), 0);
            const count = monthOrders.filter(o => !this.isCorrectionSlip(o)).length;
            const expenses = this.salaryProjection.rows
              .filter(e => { const [y, m] = e.date.split('-'); return y === lastYear && m === mStr; })
              .reduce((s, e) => s + (Number(e.amount) || 0), 0);
            return { month: i + 1, revenue, expenses, net: revenue - expenses, count };
          });
        },
        lastYearSummary() {
          const data = this.lastYearMonthlyData;
          const totalRevenue  = data.reduce((s, d) => s + d.revenue, 0);
          const totalExpenses = data.reduce((s, d) => s + d.expenses, 0);
          const netProfit     = totalRevenue - totalExpenses;
          const profitMargin  = totalRevenue > 0 ? Math.round(netProfit / totalRevenue * 100) : 0;
          return { totalRevenue, totalExpenses, netProfit, profitMargin };
        },
        // ────────────────────────────────────────────────────

        annualMonthlyData() {
          // Shared by overview and reports: one pass per ledger, retaining source order.
          const rows=Array.from({length:12},(_,i)=>({
            month:i+1,label:(i+1)+'月',revenue:0,expenses:0,net:0,count:0
          }));
          const months=new Map(rows.map(row=>[String(row.month).padStart(2,'0'),row]));
          const monthOf=date=>{
            const [year,month]=date.split('-');
            return year===this.selectedYear && months.get(month);
          };
          for(const order of this.accountingOrders){
            const row=monthOf(order.date);
            if(!row || !this.isOrderActive(order) || !order.customerName ||
              this.isBlockedSlot(order.customerName) || order.paymentMethod==='儲值進帳')continue;
            row.revenue+=Number(order.amount)||0;
            if(!this.isCorrectionSlip(order))row.count++;
          }
          for(const expense of this.salaryProjection.rows){
            const row=monthOf(expense.date);
            if(row)row.expenses+=Number(expense.amount)||0;
          }
          for(const row of rows)row.net=row.revenue-row.expenses;
          return rows;
        },
        annualSummary() {
          const data = this.annualMonthlyData;
          const totalRevenue  = data.reduce((s, d) => s + d.revenue, 0);
          const totalExpenses = data.reduce((s, d) => s + d.expenses, 0);
          const netProfit     = totalRevenue - totalExpenses;
          const activeMonths  = data.filter(d => d.revenue > 0);
          const bestMonth     = activeMonths.reduce((b, d) => d.revenue > (b?.revenue || 0) ? d : b, null);
          const worstMonth    = activeMonths.reduce((w, d) => d.revenue < (w?.revenue ?? Infinity) ? d : w, null);
          const profitMargin  = totalRevenue > 0 ? Math.round(netProfit / totalRevenue * 100) : 0;
          return { totalRevenue, totalExpenses, netProfit, bestMonth, worstMonth, profitMargin };
        },
        reportLockDifferences(){
          const differences=[];
          for(const date of Object.keys(this.closeoutRecords || {}).sort()){
            if(!date.startsWith(this.selectedYear+'-') || !this.closeoutRecords[date])continue;
            const live=this.calculateCloseoutForDate(date,null,this.reportDayIndex);
            const locked=this.getSettlementCloseoutForDate(date,this.reportDayIndex,live);
            if(['serviceRevenue','expenses','netProfit'].some(field=>live[field]!==locked[field]))
              differences.push({date,live,locked});
          }
          return differences;
        },
        periodDifferences(){
          return this.reportLockDifferences.filter(row=>row.date.startsWith(this.reportSettlementPrefix+'-'));
        },
        reportDayIndex(){
          // Keep references only. Preserve original row order and the closeout rules.
          const group=rows=>{
            const dates=new Map();
            for(const row of rows){
              if(!dates.has(row.date))dates.set(row.date,[]);
              dates.get(row.date).push(row);
            }
            return dates;
          };
          return {orders:group(this.accountingOrders),expenses:group(this.expenses)};
        },
        reportSettlementMonth() {
          if (this.selectedMonth && this.selectedMonth !== 'All') return String(this.selectedMonth).padStart(2, '0');
          const now = new Date();
          if (this.selectedYear === String(now.getFullYear())) return String(now.getMonth() + 1).padStart(2, '0');
          const latestActive = [...this.annualMonthlyData]
            .reverse()
            .find(month => month.revenue > 0 || month.expenses > 0);
          return latestActive ? String(latestActive.month).padStart(2, '0') : '01';
        },
        reportSettlementPrefix() {
          return `${String(this.selectedYear)}-${this.reportSettlementMonth}`;
        },
        settlementOrders() {
          return this.ordersForSettlementPeriod(this.reportSettlementPrefix);
        },
        settlementServiceOrders() {
          return this.settlementOrders.filter(order => order.paymentMethod !== '儲值進帳' && !this.isCorrectionSlip(order));
        },
        settlementAttendance() {
          return this.summarizeSettlementAttendance(this.settlementServiceOrders, this.monthlySettlementDailyRows);
        },
        settlementExpenses() {
          return this.expensesForSettlementPeriod(this.reportSettlementPrefix);
        },
        settlementServiceYieldRows() {
          return this.buildServiceYieldRows(this.settlementServiceOrders);
        },
        settlementYieldSummary() {
          return this.buildYieldSummary(this.settlementServiceYieldRows, this.settlementServiceOrders);
        },
        monthlySettlementDailyRows() {
          return this.settlementRowsForPeriod(this.reportSettlementPrefix, this.settlementOrders, this.settlementExpenses);
        },
        monthlyPrepaidReconciliation() {
          const [year, month] = this.reportSettlementPrefix.split('-');
          const startDate = `${year}-${month}-01`;
          const rowsByCustomer = {};
          const summary = {
            openingBalance: 0,
            topupIn: 0,
            debitOut: 0,
            adjustments: 0,
            netChange: 0,
            closingBalance: 0,
            topupCount: 0,
            debitCount: 0,
            adjustmentCount: 0
          };
          const ensureRow = customerId => {
            customerId = this.resolveMergedCustomerId(customerId);
            if (!rowsByCustomer[customerId]) {
              const customer = this.customerMap[customerId];
              rowsByCustomer[customerId] = {
                customerId,
                customerName: customer?.name || customerId || '未知顧客',
                openingBalance: 0,
                topupIn: 0,
                debitOut: 0,
                adjustments: 0,
                netChange: 0,
                closingBalance: 0
              };
            }
            return rowsByCustomer[customerId];
          };

          (this.prepaidLedger || []).forEach(entry => {
            if (!entry?.customerId || !/^\d{4}-\d{2}-\d{2}$/.test(String(entry.date || ''))) return;
            const amount = Math.round(Number(entry.signedAmount) || 0);
            if (!amount) return;
            const row = ensureRow(entry.customerId);
            if (entry.date < startDate) {
              row.openingBalance += amount;
              summary.openingBalance += amount;
              return;
            }
            if (!String(entry.date).startsWith(this.reportSettlementPrefix)) return;

            row.netChange += amount;
            summary.netChange += amount;
            const isTopupIn = amount > 0 && entry.kind === 'topup' && entry.bucket === 'topup';
            const isDebitOut = amount < 0 && entry.kind === 'debit' && entry.bucket === 'debit';
            if (isTopupIn) {
              row.topupIn += amount;
              summary.topupIn += amount;
              summary.topupCount += 1;
            } else if (isDebitOut) {
              row.debitOut += Math.abs(amount);
              summary.debitOut += Math.abs(amount);
              summary.debitCount += 1;
            } else {
              row.adjustments += amount;
              summary.adjustments += amount;
              summary.adjustmentCount += 1;
            }
          });

          const customerRows = Object.values(rowsByCustomer)
            .map(row => ({
              ...row,
              closingBalance: row.openingBalance + row.netChange
            }))
            .filter(row => row.openingBalance || row.topupIn || row.debitOut || row.adjustments || row.closingBalance)
            .sort((a, b) => Math.abs(b.closingBalance) - Math.abs(a.closingBalance) || String(a.customerName).localeCompare(String(b.customerName), 'zh-Hant'));

          summary.closingBalance = summary.openingBalance + summary.netChange;
          const expectedByOrderCustomer = new Map();
          const ledgerByOrderCustomer = new Map();
          const keyFor = (orderId, customerId) => JSON.stringify([String(orderId), String(customerId)]);

          this.accountingOrders.forEach(order => {
            if (!order?.id || !order.customerId || !String(order.date || '').startsWith(this.reportSettlementPrefix)) return;
            const expected = this.getOrderPrepaidTarget(order);
            if (!expected) return;
            const customerId = this.resolveMergedCustomerId(order.customerId);
            const key = keyFor(order.id, customerId);
            expectedByOrderCustomer.set(key, {
              orderId: String(order.id),
              customerId,
              expected: (expectedByOrderCustomer.get(key)?.expected || 0) + expected,
              order
            });
          });
          (this.prepaidLedger || []).forEach(entry => {
            if (!entry?.sourceOrderId || !entry.customerId || !String(entry.date || '').startsWith(this.reportSettlementPrefix)) return;
            const customerId = this.resolveMergedCustomerId(entry.customerId);
            const key = keyFor(entry.sourceOrderId, customerId);
            const current = ledgerByOrderCustomer.get(key) || {
              orderId: String(entry.sourceOrderId),
              customerId,
              ledger: 0
            };
            current.ledger += Number(entry.signedAmount) || 0;
            ledgerByOrderCustomer.set(key, current);
          });

          const mismatchKeys = new Set([...expectedByOrderCustomer.keys(), ...ledgerByOrderCustomer.keys()]);
          const mismatches = [...mismatchKeys].map(key => {
            const expectedRow = expectedByOrderCustomer.get(key);
            const ledgerRow = ledgerByOrderCustomer.get(key);
            const expected = Math.round(Number(expectedRow?.expected) || 0);
            const ledger = Math.round(Number(ledgerRow?.ledger) || 0);
            const customerId = expectedRow?.customerId || ledgerRow?.customerId || '';
            return {
              orderId: expectedRow?.orderId || ledgerRow?.orderId || '',
              customerId,
              customerName: this.customerMap[customerId]?.name || customerId || '未知顧客',
              expected,
              ledger,
              difference: ledger - expected
            };
          }).filter(row => row.difference !== 0);

          summary.orderExpectedNet = [...expectedByOrderCustomer.values()].reduce((sum, row) => sum + row.expected, 0);
          summary.orderLedgerNet = [...ledgerByOrderCustomer.values()].reduce((sum, row) => sum + row.ledger, 0);
          summary.orderDifference = summary.orderLedgerNet - summary.orderExpectedNet;
          summary.mismatchCount = mismatches.length;
          summary.balanced = mismatches.length === 0;
          return { ...summary, customerRows, mismatches };
        },
        monthlySettlementSummary() {
          const month = this.reportSettlementMonth;
          const year = String(this.selectedYear);
          const dailyRows = this.monthlySettlementDailyRows;
          const totals = {
            cash: 0,
            transfer: 0,
            prepaidOut: 0,
            prepaidIn: 0,
            cashPrepaidIn: 0,
            transferPrepaidIn: 0,
            actualCashIn: 0,
            serviceRevenue: 0,
            expenses: 0,
            netProfit: 0
          };
          let serviceOrdersCount = 0;
          let topupCount = 0;
          dailyRows.forEach(day => {
            totals.cash += day.cash;
            totals.transfer += day.transfer;
            totals.prepaidOut += day.prepaidOut;
            totals.prepaidIn += day.prepaidIn;
            totals.cashPrepaidIn += day.cashPrepaidIn;
            totals.transferPrepaidIn += day.transferPrepaidIn;
            totals.actualCashIn += day.actualCashIn;
            totals.serviceRevenue += day.serviceRevenue;
            totals.expenses += day.expenses;
            totals.netProfit += day.netProfit;
            serviceOrdersCount += day.serviceOrdersCount;
            topupCount += day.topupCount;
          });
          const closedDays = dailyRows.filter(day => day.source === 'snapshot').length;
          const liveDays = dailyRows.length - closedDays;
          const profitMargin = totals.serviceRevenue > 0 ? Math.round(totals.netProfit / totals.serviceRevenue * 100) : 0;
          return {
            year,
            month,
            label: `${year}/${Number(month)} 月`,
            ...totals,
            cashIn: totals.cash + totals.cashPrepaidIn,
            transferIn: totals.transfer + totals.transferPrepaidIn,
            ordersCount: serviceOrdersCount,
            topupCount,
            avgTicket: serviceOrdersCount ? Math.round(totals.serviceRevenue / serviceOrdersCount) : 0,
            profitMargin,
            businessDays: dailyRows.length,
            closedDays,
            snapshotDays: closedDays,
            liveDays,
            dailyRows,
            settlementBasis: closedDays
              ? `鎖帳快照 ${closedDays} 天${liveDays ? `，帳務明細 ${liveDays} 天` : ''}`
              : liveDays ? `依 ${liveDays} 天帳務明細計算` : '本月尚無帳務資料'
          };
        },
        monthlyReportCompleteness() {
          const s = this.monthlySettlementSummary;
          const p = this.monthlyPrepaidReconciliation;
          const period = this.reportSettlementPrefix;
          // 依預約日期歸月，無日期的行事曆診斷才使用抓取範圍。備份問題只在安全頁處理。
          const sync = (this.syncIssueItems || []).filter(issue =>
            issue.source !== 'backup' && !this.isBackupIssueType(issue.type)
            && issue.type !== 'unmatched_service_config'
            && String(issue.date || this.syncReport?.period || '').slice(0,7) === period);
          const pricing = (this.priceMatchWorkbenchRows || []).filter(row => row.periods.includes(period));
          const issueCount = sync.length + pricing.length;
          const reasons = [
            sync.length && (sync[0].message || '行事曆資料待確認'),
            pricing.length && `價目未匹配 ${pricing.length} 項（${pricing[0].serviceName}）`
          ].filter(Boolean);
          const expenseMissing = s.serviceRevenue > 0 && s.expenses === 0;
          const ready = !this.periodDifferences?.length && !this.costStatus && s.businessDays > 0 && !expenseMissing && issueCount === 0 && p.balanced;
          const items = [
            ...(this.costStatus?[{key:'fixed',label:'固定支出',value:this.costStatus,detail:'請查看支出明細',tone:'warn'}]:[]),
            {
              key: 'expenses',
              label: '支出紀錄',
              value: expenseMissing ? '尚未記錄' : `NT$ ${this.formatNumber(s.expenses)}`,
              detail: expenseMissing ? '有營收但支出為 0，淨利率暫不判定' : '已納入本月損益',
              tone: expenseMissing ? 'risk' : s.serviceRevenue ? 'good' : 'neutral'
            },
            {
              key: 'sync',
              label: '同步資料',
              value: issueCount ? `${issueCount} 項待確認` : '資料正常',
              detail: reasons.join('；') || '本月無同步或價目異常',
              tone: issueCount ? 'warn' : 'good'
            },
            {
              key: 'prepaid',
              label: '儲值帳本',
              value: p.balanced ? '帳面平衡' : '需要對帳',
              detail: `期末 NT$ ${this.formatNumber(p.closingBalance)}`,
              tone: p.balanced ? 'good' : 'risk'
            }
          ];
          return {
            ready,
            label: this.costStatus || ( ready ? '資料完整' : !s.businessDays && !issueCount && p.balanced ? '尚無資料' : '需確認'),
            className: ready ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700',
            expenseMissing,
            issueCount,
            items
          };
        },
        monthlyOperationsSummary() {
          const s = this.monthlySettlementSummary;
          const y = this.settlementYieldSummary;
          const monthIndex = Math.max(1, Number(s.month) || 1) - 1;
          const previousMonth = monthIndex > 0
            ? this.annualMonthlyData[monthIndex - 1]
            : this.lastYearMonthlyData[11];
          const previousLabel = monthIndex > 0
            ? `${s.year}/${monthIndex} 月`
            : `${Number(s.year) - 1}/12 月`;
          const previousAverage = previousMonth?.count
            ? Math.round(previousMonth.revenue / previousMonth.count)
            : 0;
          const compare = (current, previous) => {
            if (!previous) return '尚無上一個完整月份可比';
            const change = Math.round((current - previous) / previous * 100);
            return `較 ${previousLabel} ${change >= 0 ? '↑' : '↓'} ${Math.abs(change)}%`;
          };
          return {
            previousLabel,
            cards: [
              {
                key: 'revenue',
                label: '營業額',
                value: `NT$ ${this.formatNumber(s.serviceRevenue)}`,
                detail: compare(s.serviceRevenue, previousMonth?.revenue || 0),
                tone: 'brand'
              },
              {
                key: 'profit',
                label: '淨利',
                value: `NT$ ${this.formatNumber(s.netProfit)}`,
                detail: `支出 NT$ ${this.formatNumber(s.expenses)}`,
                tone: s.netProfit < 0 ? 'loss' : 'profit'
              },
              {
                key: 'orders',
                label: '服務筆數',
                value: `${s.ordersCount} 筆`,
                attendance: this.settlementAttendance,
                detail: compare(s.ordersCount, previousMonth?.count || 0),
                tone: 'neutral'
              },
              {
                key: 'ticket',
                label: '平均客單',
                value: `NT$ ${this.formatNumber(s.avgTicket)}`,
                detail: compare(s.avgTicket, previousAverage),
                tone: 'neutral'
              },
            ],
            hourly: {
              value: y.average ? `NT$ ${this.formatNumber(y.average)}` : '尚無',
              detail: y.effectiveHours ? `${y.timeBasisLabel} · 實際記錄 ${y.actualCoverage}%` : '尚無可用工時'
            }
          };
        },
        reportComparisons() {
          const year = String(this.selectedYear);
          const currentYear = this.operatingToday.slice(0,4);
          const through = this.operatingToday.slice(5);
          const partial = year === currentYear && through !== '12-31';
          const percentage = (current, previous) => previous && year <= currentYear
            ? Math.round((current - previous) / previous * 100) : null;
          // 只限制同比範圍；年度合計與匯出仍保留整年原本的數字。
          const toDate = y => {
            const inPeriod = row => row.date?.startsWith(y+'-') && row.date.slice(5) <= through;
            let totalRevenue = 0, totalExpenses = 0;
            for (const row of this.accountingOrders) {
              if (inPeriod(row) && this.isOrderActive(row) && row.customerName &&
                  !this.isBlockedSlot(row.customerName) && row.paymentMethod !== '儲值進帳')
                totalRevenue += Number(row.amount) || 0;
            }
            for (const row of this.salaryProjection.rows) {
              if (inPeriod(row)) totalExpenses += Number(row.amount) || 0;
            }
            return {totalRevenue, totalExpenses, netProfit: totalRevenue - totalExpenses};
          };
          const now = partial ? toDate(year) : this.annualSummary;
          const prior = partial ? toDate(Number(year)-1) : this.lastYearSummary;
          return {
            basis: partial ? '較去年同期（至 '+through.replace('-','/')+'）' : '較去年全年',
            revenue: percentage(now.totalRevenue, prior.totalRevenue),
            expenses: percentage(now.totalExpenses, prior.totalExpenses),
            net: percentage(now.netProfit, prior.netProfit)
          };
        },
        reportLocation(){
          if(this.activeTab!=='report')return '';
          return this.reportViewMode+':'+(this.annualNavigation?this.selectedYear:this.yieldPeriod);
        },
        heatMonths(){
          const start=(this.heatQuarter-1)*3;
          return this.desktopListLayout?this.revenueCalendar:this.revenueCalendar.slice(start,start+3);
        },
        reportTrendChart() {
          const data = this.annualMonthlyData;
          const now=this.operatingToday.slice(0,7);
          const period=i=>this.selectedYear+'-'+String(i+1).padStart(2,'0');
          const values = data.filter((_,i)=>period(i)<=now).flatMap(item => [item.revenue, item.expenses, item.net]);
          const min = Math.min(0, ...values);
          const max = Math.max(1000, ...values);
          const range = Math.max(1, max - min);
          const left = 40, right = 575, top = 15, bottom = 128;
          const yFor = value => top + ((max - value) / range) * (bottom - top);
          const points = data.map((item, index) => {
            const x = left + index * ((right - left) / 11);
            return { ...item, x, future:period(index)>now,current:period(index)===now, revenueY: yFor(item.revenue), expenseY: yFor(item.expenses), netY: yFor(item.net) };
          });
          const visible=points.filter(p=>!p.future);
          const line = key => visible.map(point => `${point.x},${point[key]}`).join(' ');
          return {
            points, visible, min, max,
            revenuePoints: line('revenueY'),
            expensePoints: line('expenseY'),
            netPoints: line('netY'),
            zeroY: yFor(0)
          };
        },
        reportBreakdownRows() {
          const source = this.reportBreakdownTab === 'income'
            ? this.annualDonutChartData.allSegments.map(item => ({ label: item.cat, amount: item.amount, percentage: item.percentage }))
            : this.expenseDonutData.allSegments.map(item => ({ label: item.cat, amount: item.amount, percentage: item.percentage }));
          return source.filter(item => item.amount > 0).sort((a, b) => b.amount - a.amount);
        },
        reportMonthlyRows() {
          return this.annualMonthlyData.filter(month => month.revenue !== 0 || month.expenses > 0);
        },
        monthRanking() {
          return [...this.annualMonthlyData]
            .filter(d => d.revenue > 0)
            .sort((a, b) => b.revenue - a.revenue);
        },
        annualBarChart() {
          const data         = this.annualMonthlyData;
          const lastYearData = this.lastYearMonthlyData;
          const maxVal = Math.max(
            ...data.map(d => Math.max(d.revenue, d.expenses)),
            ...lastYearData.map(d => d.revenue),
            1000
          );
          const W = 600, H = 110;
          const pad = { t: 10, b: 20 };
          const ch = H - pad.t - pad.b;
          const gw = W / 12;
          return data.map((d, i) => {
            const gx  = i * gw;
            const rh  = Math.max((d.revenue  / maxVal) * ch, d.revenue  > 0 ? 3 : 0);
            const eh  = Math.max((d.expenses / maxVal) * ch, d.expenses > 0 ? 2 : 0);
            const ly  = lastYearData[i].revenue > 0
              ? H - pad.b - (lastYearData[i].revenue / maxVal) * ch
              : null;
            return {
              ...d,
              gx, gw,
              rx: gx + gw * 0.10, rw: gw * 0.40, ry: H - pad.b - rh, rh,
              ex: gx + gw * 0.54, ew: gw * 0.30, ey: H - pad.b - eh, eh,
              lx:  gx + gw / 2,
              lastRevenue: lastYearData[i].revenue,
              lastY: ly
            };
          });
        },
        annualCategoryBreakdown() {
          const cats = { '剪髮': 0, '燙髮': 0, '染髮': 0, '洗護其他': 0, '更正': 0 };
          this.accountingOrders
            .filter(o => {
              const [y] = o.date.split('-');
              return y === this.selectedYear && o.customerName
                && this.isOrderActive(o)
                && !this.isBlockedSlot(o.customerName)
                && o.paymentMethod !== '儲值進帳';
            })
            .forEach(o => {
              const cat = this.isCorrectionSlip(o) ? '更正' : (o.category || this.classifyCategory(o.serviceName));
              if (cats[cat] !== undefined) cats[cat] += Number(o.amount) || 0;
              else cats['洗護其他'] += Number(o.amount) || 0;
            });
          return cats;
        },
        annualDonutChartData() {
          const cats = this.annualCategoryBreakdown;
          const total = Object.values(cats).reduce((s, v) => s + v, 0);
          const r = 55, circumference = 2 * Math.PI * r;
          const meta = {
            '剪髮': { color: '#FF2D55' },
            '燙髮': { color: '#32ADE6' },
            '染髮': { color: '#AF52DE' },
            '洗護其他': { color: '#34C759' },
            '更正': { color: '#FF9F0A' }
          };
          let cumulative = 0;
          const allSegments = Object.entries(cats).map(([cat, amount]) => {
            const ratio = total > 0 ? amount / total : 0;
            return { cat, amount, ratio, percentage: Math.round(ratio * 100), ...meta[cat] };
          });
          const segments = allSegments.filter(s => s.amount > 0).map(s => {
            const length = s.ratio * circumference;
            const offset = circumference - cumulative;
            cumulative += length;
            return { ...s, length, offset };
          });
          return { segments, allSegments, total, circumference };
        },
        expenseDonutData() {
          const cats = {};
          this.expenseCategories.forEach(cat => { cats[cat] = 0; });
          this.salaryProjection.rows
            .filter(e => { const [y] = e.date.split('-'); return y === this.selectedYear; })
            .forEach(e => { cats[e.category] = (cats[e.category] || 0) + (Number(e.amount) || 0); });
          const total = Object.values(cats).reduce((s, v) => s + v, 0);
          const r = 55, circumference = 2 * Math.PI * r;
          const meta = Object.fromEntries(this.expenseCategories.map(cat => {
            const info = this.getExpenseCategoryInfo(cat);
            return [cat, { color: info.chartColor }];
          }));
          let cumulative = 0;
          const allSegments = Object.entries(cats).map(([cat, amount]) => {
            const ratio = total > 0 ? amount / total : 0;
            return { cat, amount, ratio, percentage: Math.round(ratio * 100), ...(meta[cat] || { color: '#8E8E93' }) };
          });
          const segments = allSegments.filter(s => s.amount > 0).map(s => {
            const length = s.ratio * circumference;
            const offset = circumference - cumulative;
            cumulative += length;
            return { ...s, length, offset };
          });
          return { segments, allSegments, total, circumference };
        },
        // ────────────────────────────────────────────────────

        filteredInventory() {
          const query = this.inventorySearchQuery.trim().toLowerCase();
          return this.inventory
            .filter(item => {
              const stock = Number(item.stock) || 0;
              const searchMatch = !query
                || String(item.name || '').toLowerCase().includes(query)
                || String(item.notes || '').toLowerCase().includes(query);
              const statusMatch = this.inventoryFilterMode === 'all'
                || (this.inventoryFilterMode === 'low' && this.isInventoryLow(item))
                || (this.inventoryFilterMode === 'restock' && (stock===0 || stock < this.inventorySafetyStock(item)))
                || (this.inventoryFilterMode === 'out' && stock === 0);
              return searchMatch && statusMatch;
            })
            .sort((a, b) => {
              const priority = item=>Number(item.stock)===0 ? 0 : this.isInventoryLow(item) ? 1 : 2;
              const rank = priority(a)-priority(b);
              if(rank) return rank;
              const stockDiff = (Number(a.stock) || 0) - (Number(b.stock) || 0);
              return stockDiff || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
            });
        },
        inventoryReplenishmentItems() {
          return this.inventory
            .filter(item => (Number(item.stock) || 0) === 0 || this.isInventoryLow(item))
            .sort((a, b) => {
              const aStock = Number(a.stock) || 0;
              const bStock = Number(b.stock) || 0;
              if (aStock === 0 && bStock !== 0) return -1;
              if (bStock === 0 && aStock !== 0) return 1;
              return (aStock - bStock) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
            });
        },
        inventorySummary() {
          const totals={items:this.inventory.length,units:0,low:0,out:0};
          for(const item of this.inventory){
            const stock=Number(item.stock)||0;
            totals.units+=Math.max(0,stock);
            if(this.isInventoryLow(item))totals.low++;
            if(stock===0)totals.out++;
          }
          return totals;
        },
        lowStockItems() {
          return this.inventory.filter(item => (Number(item.stock) || 0) === 0 || this.isInventoryLow(item));
        },
        expenseBreakdown() {
          const breakdown = {};
          this.expenseCategories.forEach(cat => {
            breakdown[cat] = 0;
          });
          this.periodExpenses.forEach(e => {
            const cat = e.category;
            if (breakdown[cat] !== undefined) {
              breakdown[cat] += (Number(e.amount) || 0);
            } else {
              breakdown['其他'] = (breakdown['其他'] || 0) + (Number(e.amount) || 0);
            }
          });
          return breakdown;
        },
        serviceDictionary() {
          return MomoCore.buildServiceMetricDictionary(this.servicesConfig, 'duration');
        },
        priceDictionary() {
          return MomoCore.buildServiceMetricDictionary(this.servicesConfig, 'price');
        },
        serviceConfigHasChanges() {
          return JSON.stringify(this.tempServicesConfig || []) !== JSON.stringify(this.servicesConfig || []);
        },
        newOrderDraftDirty() {
          return Boolean(
            String(this.newOrder.customerId || '').trim()
            || String(this.newOrder.customerName || '').trim()
            || String(this.newOrder.serviceName || '').trim()
            || (this.newOrder.amount !== null && this.newOrder.amount !== '')
            || (this.newOrder.cashAmount !== null && this.newOrder.cashAmount !== '')
            || this.newOrder.paymentMethod !== '現金'
            || this.newOrder.topupChannel !== '現金'
          );
        },
        newExpenseDraftDirty() {
          return Boolean(
            (this.newExpense.amount !== null && this.newExpense.amount !== '')
            || this.newExpense.paymentMethod !== '現金'
            || String(this.newExpense.notes || '').trim()
          );
        },
        newInventoryDraftDirty() {
          return Boolean(
            String(this.newInventory.name || '').trim()
            || (this.newInventory.stock !== null && this.newInventory.stock !== '')
            || String(this.newInventory.notes || '').trim()
            || Number(this.newInventory.minStock) !== 3
          );
        },
        closeoutDraftDirty() {
          const record = this.selectedCloseoutRecord;
          const currentCount = this.closeoutCashCount === null || this.closeoutCashCount === ''
            ? null
            : Number(this.closeoutCashCount);
          const savedCount = record ? Number(record.countedCash) : null;
          const currentOpeningCash = Math.max(0, Number(this.closeoutOpeningCash) || 0);
          const savedOpeningCash = record ? Math.max(0, Number(record.openingCash) || 0) : 0;
          return currentCount !== savedCount
            || currentOpeningCash !== savedOpeningCash
            || String(this.closeoutNote || '').trim() !== String(record?.note || '').trim();
        },
        hasUnsavedAppWork() {
          const dirtyOrderEdit = Object.entries(this.orderEditDrafts || {}).some(([id, draft]) => {
            const order = this.orders.find(row => String(row.id) === String(id));
            return Boolean(order) && this.orderAuditFields().some(field =>
              JSON.stringify(order?.[field] ?? null) !== JSON.stringify(draft?.[field] ?? null)
            );
          });
          const dirtyExpenseEdit = Object.entries(this.expenseEditDrafts || {}).some(([id, draft]) => {
            const expense = this.expenses.find(row => String(row.id) === String(id));
            return Boolean(expense) && ['date', 'category', 'amount', 'paymentMethod', 'notes'].some(field =>
              JSON.stringify(expense?.[field] ?? null) !== JSON.stringify(draft?.[field] ?? null)
            );
          });
          const dirtyInventoryEdit = Object.entries(this.inventoryEditDrafts || {}).some(([id, draft]) => {
            const item = this.inventory.find(row => String(row.id) === String(id));
            if (!item) return false;
            const current = this.cloneInventoryForDraft(item);
            return ['name', 'stock', 'minStock', 'notes'].some(field =>
              JSON.stringify(current?.[field] ?? null) !== JSON.stringify(draft?.[field] ?? null)
            );
          });
          const dirtyCrmEdit = Object.entries(this.crmEditDrafts || {}).some(([id, draft]) => {
            const customer = this.customerMap[id];
            return Boolean(customer) && JSON.stringify(this.buildCrmDraft(customer)) !== JSON.stringify(draft);
          });
          return this.newOrderDraftDirty
            || this.newExpenseDraftDirty
            || this.newInventoryDraftDirty
            || (this.showCloseoutSheet && this.closeoutDraftDirty)
            || (this.showServiceConfigModal && this.serviceConfigHasChanges)
            || dirtyOrderEdit
            || dirtyExpenseEdit
            || dirtyInventoryEdit
            || dirtyCrmEdit;
        },
        hasProtectedAppActivity() {
          return this.hasUnsavedAppWork
            || this.deviceRecoveryBusy
            || Object.values(this.formActionBusy || {}).some(Boolean)
            || Boolean(this.confirmModal?.show)
            || this.syncing
            || this.cloudSyncInFlight
            || this.cloudBackupStatus === 'restoring';
        },
        pwaUpdateMessage() {
          if (this.pwaUpdateApplying) return '正在切換至新版本，請稍候。';
          if (this.hasUnsavedAppWork) return '目前有尚未儲存的內容，完成後再更新。';
          if (this.hasProtectedAppActivity) return '目前正在同步或儲存，完成後再更新。';
          if (this.pwaUpdateDeferred) return '已保留新版，現在可安心套用。';
          return '更新後只會重新載入一次，本機資料仍會保留。';
        },
        filteredTempServicesConfigRows() {
          const query = String(this.serviceConfigSearchQuery || '').trim().toLowerCase();
          return (this.tempServicesConfig || [])
            .map((service, index) => ({ service, index }))
            .filter(row => !query || String(row.service?.name || '').toLowerCase().includes(query));
        }
      },
      watch: {
        ordersLedgerScope() {
          this.ordersVisibleDayCount = ORDERS_PAGE_DAY_BATCH;
        },
        cloudOrdersPeriod() {
          this.cloudOrdersVisibleLimit = 40;
          if(this.locatedOrder && this.locatedOrder.period!==this.cloudOrdersPeriod){
            if(this.ordersSearchQuery===this.locatedOrder.label) this.ordersSearchQuery='';
            this.locatedOrder=null;
          }
          this.releaseExpenseMatch();
        },
        safetyMaintenanceSection(section) {
          if (section === 'maintenance') this.initializeLocalDiagnostics();
        },
        activeTab(newVal) {
          if(this.flowBack?.tab!==newVal)this.flowBack=null;
          if(newVal==='report' && this.selectedMonth==='All' && this.reportViewMode==='monthly') this.setReportViewMode('annual');
          this.showMobileMorePages = false;
          if (newVal !== 'crm') {
            this.expandedCrmCustomerName = null;
            this.crmShowInsights = false;
            this.crmShowMoreFilters = false;
          }
          if (newVal !== 'orders') this.ordersShowFilters = false;
          if (newVal !== 'safety') {
            this.safetyMaintenanceSection = '';
            this.safetyMaintenanceView = 'backup';
            this.safetyShowAllIssues = false;
            this.safetyShowAllCloudBackups = false;
            this.safetyLocalSnapshotLimit = 5;
            this.runtimeDiagnosticsExpanded = false;
          }
          if (newVal !== 'report') {
            this.heatOpen=false;
            this.reportShowPrepaidDetails = false;
            this.showYieldOptions = false;
          }
        },
        expandedCrmCustomerName(id,previous) {
          this.crmBasicOpen=false;
          this.crmMergeOpen=false;
          this.crmPane=this._flowRestore?.customer===id ? this._flowRestore.pane || 'overview' : 'overview';
          this.swipeKey='';
          if(this.activeTab!=='crm')return;
          this.$nextTick(()=>{
            const card=document.getElementById('crm-card-'+(id||previous));
            const control=card?.querySelector(id?'.crm-profile-close':'.crm-customer-summary');
            if(!document.querySelector('dialog[open],.momo-dialog-overlay'))control?.focus({preventScroll:true});
          });
        },
        crmSearchQuery() {
          this.resetCrmVisibleLimit();
        },
        crmFilterMode() {
          this.resetCrmVisibleLimit();
        },
        crmSortMode() {
          this.resetCrmVisibleLimit();
        },
        prepaidLedgerSearchQuery(){this.crmLedgerLimit=30;},
        prepaidLedgerFilter(){this.crmLedgerLimit=30;},
        crmViewMode(newVal) {
          this.crmLedgerLimit=30;
          if (newVal !== 'customers') {
            this.expandedCrmCustomerName = null;
            this.crmShowInsights = false;
            this.crmShowMoreFilters = false;
          }
        },
        'newOrder.customerName'(newVal) {
          if (!this.newOrder.customerId) return;
          const selected = this.customerMap[this.newOrder.customerId];
          if (!selected || this.normalizeCustomerName(selected.name) !== this.normalizeCustomerName(newVal)) {
            this.newOrder.customerId = '';
          }
        },
        'newOrder.paymentMethod'(method){
          if(method==='現金＋儲值扣款') this.$nextTick(()=>this.$refs.mixedCash?.scrollIntoView({block:'center'}));
        },
        'newOrder.amount'(v){ if(v==null || v==='') this.manualPrice=false; },
        'newOrder.serviceName'(name,previous){
          const price=name && this.getServicePrice(name);
          if(this.manualPrice || this.isTopupForm) return;
          if(price>0) this.newOrder.amount=price;
          else if(previous && this.newOrder.amount===this.getServicePrice(previous)) this.newOrder.amount=null;
        }
      },
      async mounted() {
        if (desktopListMedia.addEventListener) desktopListMedia.addEventListener('change', this.updateDesktopListLayout);
        else desktopListMedia.addListener(this.updateDesktopListLayout);
        this.updateDesktopListLayout();
        if (this.iosPerfMode) document.body.classList.add('momo-ios-perf');
        this.initializeLocalDiagnostics();
        const journal = safeParse(localStorage.getItem('momo_restore_in_progress'), null);
        if (journal?.version === 2) await this.recoverInterruptedDeviceCommit(journal);
        try {
          await this.loadFromLocalStorage();
        } catch (error) {
          console.warn('Device startup write postponed:', error);
          await this.loadFromLocalStorage({ readOnly: true });
          this.storageRecoveryBlocked ||= { detectedAt: new Date().toISOString(), reason: 'startup_write_failed', message: error?.message };
        }
        this.refreshLocalBackupSnapshots();
        this.archiveLegacyCloudReviews();
        this.startRuntimeMonitoring();
        this.applyLocalRuntimeMonitorQaRoute();
        const startupTone = this.storageRecoveryBlocked ? 'error' : this.storageRecoveryNotice ? 'warning' : 'ok';
        const startupMessage = this.storageRecoveryBlocked
          ? (this.storageRecoveryBlocked.reason === 'startup_write_failed' ? '本機暫時無法寫入，已保留原帳並暫停同步。請先下載 JSON，不要清除瀏覽器資料。'
            : '偵測到中斷的資料寫入，已停止自動同步，請從保護快照還原')
          : this.storageRecoveryNotice
            ? '偵測到中斷的資料寫入，已自動回復上次完整版本'
            : 'App 已開啟，本機資料可立即使用';
        this.recordRuntimeDiagnostic('startup', startupTone, startupMessage, {
          version: this.appVersion,
          localDataCount: this.localDataCount
        });
        if (this.storageRecoveryBlocked) this.showToast(startupMessage, 'error', 10000);
        else if (this.storageRecoveryNotice) {
          this.showToast(startupMessage, 'warning', 8000);
          localStorage.removeItem('momo_storage_recovery_notice');
          this.storageRecoveryNotice = null;
        }
        if (this.storageRecoveryBlocked) {
          this.authLoading = false;
          this.calendarAutoSyncStatus = 'error';
          this.calendarAutoSyncMessage = '資料回復待處理，自動同步已暫停';
        } else {
          this.initAuth()
            .catch((error) => {
              this.recordRuntimeDiagnostic('startup', 'warning', '後端初始化失敗，已保留本機模式', {
                error: String(error?.message || error)
              });
            })
            .finally(() => {
              this.scheduleRowDeletionSync();
              this.scheduleInitialCalendarAutoSync();
              this.applyLocalRuntimeMonitorQaRoute();
            });
        }
        this.setupPwaUpdateListener();
        this.scheduleStartupSystemCheck();
        window.addEventListener('online', () => {
          this.online = true;
          if (this.storageRecoveryBlocked) return;
          if (this.cloudPendingWrite) this.retryDeviceCloudSync();
          else this.checkRemoteVersions();
          this.scheduleRowDeletionSync();
          this.scheduleCloudBackupWork();
          if (this.calendarSyncFallbackActive && !this.calendarSyncRetryTimer) {
            this.scheduleCalendarSyncRetry({ automatic: true, silent: true, retryAttempt: 0 }, 1500, '網路連線已恢復');
          } else {
            this.scheduleInitialCalendarAutoSync(1500);
          }
        });
        window.addEventListener('offline', () => { this.online = false; });
        if (this.isIOSDevice && !this.isStandalone && localStorage.getItem('momo_ios_guide_dismissed') !== '1') {
          setTimeout(() => { this.showIosGuide = true; }, 1200);
        }

        // 關閉 Dropdown（點擊其他地方）
        window.addEventListener('click', (e) => {
          if (!e.target.closest('.relative')) {
            this.showDataTools = false;
          }
        });

      },
      beforeUnmount() {
        if (desktopListMedia.removeEventListener) desktopListMedia.removeEventListener('change', this.updateDesktopListLayout);
        else desktopListMedia.removeListener(this.updateDesktopListLayout);
        this.stopRuntimeMonitoring();
        if (this.rowDeletionTimer) clearTimeout(this.rowDeletionTimer);
          if (this.cloudUploadRetryTimer) clearTimeout(this.cloudUploadRetryTimer);
        if (this.cloudVersionPollTimer) clearInterval(this.cloudVersionPollTimer);
        if (this.cloudSyncTimer) clearTimeout(this.cloudSyncTimer);
        if (this.cloudBackupTimer) clearTimeout(this.cloudBackupTimer);
        if (this.calendarAutoSyncTimer) clearTimeout(this.calendarAutoSyncTimer);
        if (this.calendarSyncRetryTimer) clearTimeout(this.calendarSyncRetryTimer);
        if (this.headerSyncFeedbackTimer) clearTimeout(this.headerSyncFeedbackTimer);
        if (this.pwaAutoCheckTimer) clearTimeout(this.pwaAutoCheckTimer);
        if (this.pwaAutoCheckInterval) clearInterval(this.pwaAutoCheckInterval);
        if (this.startupSystemCheckTimer) clearTimeout(this.startupSystemCheckTimer);
        if (this.startupSystemCheckIdleHandle && 'cancelIdleCallback' in window) {
          window.cancelIdleCallback(this.startupSystemCheckIdleHandle);
        }
        document.body.classList.remove('momo-ios-perf');
      },
      methods: {
        updateDesktopListLayout() {
          this.desktopListLayout = desktopListMedia.matches;
        },
        applyLocalRuntimeMonitorQaRoute() {
          if (!['localhost', '127.0.0.1'].includes(window.location.hostname)) return false;
          const params = new URLSearchParams(window.location.search);
          const runtimeMonitorCheck = params.get('runtime_monitor_check') === '1';
          const crmObservationCheck = params.get('crm_observation_check') === '1';
          const dataCorrectionCheck = params.get('data_correction_check') === '1';
          const customerKpiCheck = params.get('customer_kpi_check') === '1';
          if (!runtimeMonitorCheck && !crmObservationCheck && !dataCorrectionCheck && !customerKpiCheck) return false;
          this.localQaRoute = dataCorrectionCheck
            ? 'data-correction'
            : customerKpiCheck
              ? 'customer-kpis'
              : crmObservationCheck
                ? 'crm-observation'
                : 'runtime-monitor';
          this.showAuthSheet = false;
          if (dataCorrectionCheck) {
            this.activeTab = 'safety';
            this.safetyMaintenanceSection = '';
            this.dataCorrectionFilter = 'all';
          } else if (crmObservationCheck || customerKpiCheck) {
            this.activeTab = 'crm';
            this.crmViewMode = 'customers';
            this.crmShowInsights = crmObservationCheck;
            this.crmSortMode = crmObservationCheck ? 'observation' : 'lastDate';
          } else {
            this.activeTab = 'safety';
            this.safetyMaintenanceSection = 'advanced';
            this.safetyMaintenanceView = 'system';
          }
          return true;
        },
        scheduleStartupSystemCheck(delay = 8000) {
          if (this.startupSystemCheckTimer) clearTimeout(this.startupSystemCheckTimer);
          if (this.startupSystemCheckIdleHandle && 'cancelIdleCallback' in window) {
            window.cancelIdleCallback(this.startupSystemCheckIdleHandle);
          }
          const run = () => {
            this.startupSystemCheckTimer = null;
            this.startupSystemCheckIdleHandle = null;
            if (document.hidden) {
              this.startupSystemCheckTimer = setTimeout(() => this.scheduleStartupSystemCheck(0), 5000);
              return;
            }
            this.runSystemStatusCheck(false).catch(error => {
              console.warn('Startup system check skipped:', error);
            });
          };
          this.startupSystemCheckTimer = setTimeout(() => {
            this.startupSystemCheckTimer = null;
            if ('requestIdleCallback' in window) {
              this.startupSystemCheckIdleHandle = window.requestIdleCallback(run, { timeout: 6000 });
            } else {
              run();
            }
          }, Math.max(0, Number(delay) || 0));
        },
        scrollToTopForNavigation() {
          window.scrollTo({ top: 0, behavior: this.iosPerfMode || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        },
        scrollElementIntoViewForNavigation(element, options = {}) {
          if (!element) return;
          element.scrollIntoView({
            block: options.block || 'start',
            inline: options.inline || 'nearest',
            behavior: this.iosPerfMode || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
          });
        },
        inventorySafetyStock(item = {}) {
          const value = Number(item.minStock);
          return Number.isFinite(value) && value > 0 ? Math.round(value) : 3;
        },
        inventoryStockPercent(item = {}) {
          const stock = Math.max(0, Number(item.stock) || 0);
          return Math.min(100, Math.round((stock / this.inventorySafetyStock(item)) * 100));
        },
        isInventoryLow(item = {}) {
          const stock = Number(item.stock) || 0;
          return stock > 0 && stock < this.inventorySafetyStock(item);
        },
        summarizeSettlementAttendance(orders, dailyRows) {
          const people = new Set(), rowsByDate = new Map();
          let unidentified = 0;
          for (const order of orders) {
            rowsByDate.set(order.date, (rowsByDate.get(order.date) || 0) + 1);
            const group = this.customerDisplayGroup(order.customerId, order.customerName);
            if (group) {
              people.add('id:' + group.id);
              continue;
            }
            const name = MomoCore.customerTitleKey(order.customerName);
            if (!name) {
              unidentified++;
              continue;
            }
            people.add('name:' + name);
          }
          const snapshotMismatch = dailyRows.some(day => day.source === 'snapshot'
            && day.serviceOrdersCount !== (rowsByDate.get(day.date) || 0));
          const notes = [];
          if (unidentified) notes.push(`${unidentified} 筆無法辨識顧客`);
          if (snapshotMismatch) notes.push('鎖帳筆數與明細不同，人數依現有明細');
          const label = notes.length ? `明細可辨識 ${people.size} 位顧客` : `來自 ${people.size} 位顧客`;
          return { count: people.size, label, note: notes.join('；') };
        },
        expensesForSettlementPeriod(prefix) {
          const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
          return (this.salaryProjection.rows || [])
            .filter(expense => validDate(expense?.date) && String(expense.date).startsWith(prefix))
            .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)));
        },
        settlementRowsForPeriod(prefix, orders, expenses) {
          const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
          const dates = new Set();

          orders.forEach(order => {
            if (validDate(order.date)) dates.add(order.date);
          });
          expenses.forEach(expense => {
            if (validDate(expense.date)) dates.add(expense.date);
          });
          Object.entries(this.closeoutRecords || {}).forEach(([key, record]) => {
            const date = record?.date || key;
            if (validDate(date) && String(date).startsWith(prefix)) dates.add(date);
          });

          return [...dates]
            .sort()
            .map(date => {
              const row = this.getSettlementCloseoutForDate(date,this.reportDayIndex);
              const delta = this.salaryProjection.deltas.get(date);
              if (!delta || row.source==='snapshot') return row;
              return {...row,expenses:row.expenses+delta,netProfit:row.netProfit-delta};
            });
        },
        ordersForSettlementPeriod(prefix) {
          return this.accountingOrders.filter(order => /^\d{4}-\d{2}-\d{2}$/.test(order?.date || '')
            && order.date.startsWith(prefix) && this.isOrderActive(order) && order.customerName && !this.isBlockedSlot(order.customerName))
            .sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
        },
        homeCurrentPeriod() {
          const year = this.selectedYear;
          const month = this.selectedMonth;
          return { year, month, prefix: month === 'All' ? year + '-' : year + '-' + month };
        },
        rememberHome(tab){
          this.flowBack={home:true,tab,label:'返回總覽',year:this.selectedYear,month:this.selectedMonth,
            y:scrollY,index:this.trendIndex,today:this.homeTodayOpen,receipt:this.homeReceiptOpen};
        },
        openHomeOrders(entry=null,point=null){
          this.rememberHome('orders');
          if(entry)return this.studioPick({kind:'order',item:entry});
          this.ordersCustomerHistoryId=null;
          this.locatedOrder=null;
          this.clearOrdersFilters();
          this.collapsedOrderDates={};
          if(point){
            const number=String(point.index+1).padStart(2,'0');
            if(this.selectedMonth==='All')this.selectedMonth=number;
            else this.ordersSearchQuery=this.cloudOrdersPeriod+number;
          }
          this.activeTab='orders';
          this.scrollToTopForNavigation();
        },
        openHomeMonthReport() {
          this.rememberHome('report');
          this.setReportViewMode(this.selectedMonth === 'All' ? 'annual' : 'monthly');
          this.activeTab = 'report';
          this.scrollToTopForNavigation();
        },
        calculateCloseoutForDate(date, openingCash = null, index = null) {
          const closeoutOrders = (index ? index.orders.get(date) || [] : this.accountingOrders)
            .filter(o => this.isOrderActive(o) && o.date === date && o.customerName && !this.isBlockedSlot(o.customerName));
          const closeoutExpenses = index ? index.expenses.get(date) || [] : this.expenses.filter(e => e.date === date);
          const savedOpeningCash = this.closeoutRecords?.[date]?.openingCash;
          const resolvedOpeningCash = openingCash === null || openingCash === undefined
            ? savedOpeningCash
            : openingCash;
          return MomoCore.calculateCloseoutTotals(closeoutOrders, closeoutExpenses, {
            openingCash: resolvedOpeningCash
          });
        },
        getSettlementCloseoutForDate(date,index=null,live=this.calculateCloseoutForDate(date,null,index)) {
          const record = this.closeoutRecords?.[date];
          if (!record) {
            return {
              date,
              source: 'live',
              sourceLabel: '帳務明細',
              ...live
            };
          }

          const amount = value => Math.round(Number(value) || 0);
          const cash = amount(record.cash);
          const transfer = amount(record.transfer);
          const prepaidOut = amount(record.prepaidOut);
          const prepaidIn = amount(record.prepaidIn);
          const cashPrepaidIn = amount(record.cashPrepaidIn);
          const transferPrepaidIn = amount(record.transferPrepaidIn);
          const serviceRevenue = amount(record.serviceRevenue);
          const expenses = amount(record.expenses);
          const openingCash = amount(record.openingCash);
          const cashExpenses = record.cashExpenses === undefined || record.cashExpenses === null
            ? Math.max(0, live.cashExpenses)
            : Math.max(0, amount(record.cashExpenses));
          const netProfit = record.netProfit === undefined || record.netProfit === null
            ? serviceRevenue - expenses
            : amount(record.netProfit);
          const ordersCount = Math.max(0, amount(record.ordersCount));
          const rawTopupCount = record.topupCount;
          const rawServiceOrdersCount = record.serviceOrdersCount;
          const topupCount = rawTopupCount === undefined || rawTopupCount === null
            ? Math.max(0, live.topupCount)
            : Math.max(0, amount(rawTopupCount));
          const serviceOrdersCount = rawServiceOrdersCount === undefined || rawServiceOrdersCount === null
            || (ordersCount > 0 && amount(rawServiceOrdersCount) === 0 && amount(rawTopupCount) === 0 && live.serviceOrdersCount > 0)
            ? Math.max(0, ordersCount ? (ordersCount - topupCount || live.serviceOrdersCount) : live.serviceOrdersCount)
            : Math.max(0, amount(rawServiceOrdersCount));
          const actualCashIn = record.actualCashIn === undefined || record.actualCashIn === null
            ? cash + cashPrepaidIn
            : amount(record.actualCashIn);
          const expectedCash = record.expectedCash === undefined || record.expectedCash === null
            ? openingCash + actualCashIn - cashExpenses
            : amount(record.expectedCash);
          const countedCash = record.countedCash === undefined || record.countedCash === null
            ? expectedCash
            : amount(record.countedCash);

          return {
            date,
            source: 'snapshot',
            sourceLabel: '打烊快照',
            openingCash,
            cash,
            transfer,
            prepaidOut,
            prepaidIn,
            cashPrepaidIn,
            transferPrepaidIn,
            other: amount(record.other),
            serviceRevenue,
            actualCashIn,
            cashExpenses,
            expenses,
            netProfit,
            ordersCount,
            serviceOrdersCount,
            topupCount,
            expectedCash,
            countedCash,
            difference: record.difference === undefined || record.difference === null
              ? countedCash - expectedCash
              : amount(record.difference),
            note: record.note || '',
            completedAt: record.completedAt || null
          };
        },
        readRuntimeMemory() {
          const memory = typeof performance !== 'undefined' ? performance.memory : null;
          return {
            usedBytes: Math.max(0, Number(memory?.usedJSHeapSize) || 0),
            limitBytes: Math.max(0, Number(memory?.jsHeapSizeLimit) || 0),
            totalBytes: Math.max(0, Number(memory?.totalJSHeapSize) || 0)
          };
        },
        inferRuntimeCause() {
          if (this.syncing) return { cause: 'calendar_sync', causeLabel: 'Google Calendar 同步' };
          if (this.cloudSyncInFlight) return { cause: 'cloud_sync', causeLabel: 'Supabase 雲端同步' };
          if (['loading', 'saving', 'restoring'].includes(this.cloudBackupStatus) || this.backupStatus === 'saving') {
            return { cause: 'cloud_backup', causeLabel: '雲端備份處理' };
          }
          if (this.safetyChecking) return { cause: 'safety_check', causeLabel: '資料安全檢查' };
          if (this.pwaCheckingUpdate || this.pwaUpdateApplying) return { cause: 'app_update', causeLabel: 'App 更新檢查' };
          if (this.activeTab === 'crm') return { cause: 'crm_render', causeLabel: '顧客 CRM 畫面重算' };
          if (this.activeTab === 'report') return { cause: 'report_render', causeLabel: '報表畫面重算' };
          return { cause: 'unknown', causeLabel: '背景工作或瀏覽器資源不足' };
        },
        normalizeRuntimeDiagnosticMeta(meta = {}) {
          try {
            const json = JSON.stringify(meta, (key, value) => {
              if (/password|token|authorization|publishablekey|apikey/i.test(key)) return '[redacted]';
              if (typeof value === 'string') {
                return value
                  .replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, 'Bearer [redacted]')
                  .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted-jwt]')
                  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
                  .slice(0, 600);
              }
              if (typeof value === 'bigint') return Number(value);
              return value;
            });
            return json ? JSON.parse(json) : {};
          } catch (error) {
            return { metaError: String(error?.message || error).slice(0, 160) };
          }
        },
        captureRuntimeContext(extra = {}) {
          const liveMemory = this.readRuntimeMemory();
          const memory = this.runtimeHealthSample?.supported ? this.runtimeHealthSample : MomoCore.classifyMemoryPressure(liveMemory);
          return this.normalizeRuntimeDiagnosticMeta({
            appVersion: this.appVersion,
            sessionId: this.runtimeSessionId || null,
            page: this.activeTab,
            visible: !document.hidden,
            online: navigator.onLine,
            standalone: this.isStandalone,
            deviceMemoryGb: Number(navigator.deviceMemory) || null,
            hardwareConcurrency: Number(navigator.hardwareConcurrency) || null,
            dataCount: this.localDataCount,
            ordersCount: this.orders?.length || 0,
            customersCount: this.customers?.length || 0,
            prepaidLedgerCount: this.prepaidLedger?.length || 0,
            syncing: Boolean(this.syncing),
            calendarSyncStatus: this.calendarAutoSyncStatus,
            cloudStatus: this.cloudStatus,
            cloudSyncInFlight: Boolean(this.cloudSyncInFlight),
            cloudBackupStatus: this.cloudBackupStatus,
            safetyChecking: Boolean(this.safetyChecking),
            memorySupported: Boolean(memory.supported),
            heapUsedBytes: liveMemory.usedBytes,
            heapLimitBytes: liveMemory.limitBytes,
            heapPercent: memory.percent,
            ...this.inferRuntimeCause(),
            ...extra
          });
        },
        compactCalendarSyncReport(report) {
          if (!report || typeof report !== 'object' || Array.isArray(report) || !Number.isFinite(Date.parse(report.syncedAt))) return null;
          const pick = (row, fields) => Object.fromEntries(fields.filter(key => row?.[key] !== undefined).map(key => [key, row[key]]));
          const issueFields = ['id', 'type', 'code', 'severity', 'title', 'message', 'at', 'source', 'date', 'sourceEventId',
            'orderId', 'customerId', 'customerIds', 'customerName', 'serviceName', 'amount', 'unmatchedServices', 'count', 'affectedCount', 'duration', 'price'];
          return {
            ...pick(report, ['syncedAt', 'period', 'received', 'merged', 'updated', 'unchanged', 'cancelled', 'skipped', 'warnings', 'quarantined',
              'cloudAppendOnly', 'cloudConfirmed', 'cloudDeferred', 'localDeferred', 'localAppended', 'cloudAppendUnavailable','addedAmount','deviceSaved']),
            diagnostics: Object.fromEntries(Object.entries(report.diagnostics || {}).filter(([, value]) => Number.isFinite(value))),
            issues: (Array.isArray(report.issues) ? report.issues : [])
              .filter(issue => issue?.type && issue.type !== 'missing_description').map(issue => pick(issue, issueFields)),
            unmatchedServices: (Array.isArray(report.unmatchedServices) ? report.unmatchedServices : [])
              .filter(row => row && (row.serviceName || row.name)).map(row => ({
                ...pick(row, ['serviceName', 'name', 'customerName', 'latestDate', 'count', 'unmatchedServices']),
                ...(row.example ? { example: pick(row.example, issueFields) } : {})
              }))
          };
        },
        retainRuntimeDiagnostic(row) {
          return row?.id && row?.message && Number.isFinite(Date.parse(row.at)) &&
            (['warning', 'error'].includes(row.tone) || row.meta?.cause === 'unclean_shutdown');
        },
        runtimeDiagnosticSignature(row) {
          return JSON.stringify([row.category, row.tone, row.meta?.dedupeKey || row.message, row.meta?.page]);
        },
        compactRuntimeDiagnostics(...sources) {
          const rows = sources.flatMap(source => Array.isArray(source) ? source : []).filter(this.retainRuntimeDiagnostic);
          rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
          const seenIds = new Set();
          const seenSignatures = new Map();
          const result = [];
          let bytes = 2; // The opening and closing array brackets.
          for (const row of rows) {
            const signature = this.runtimeDiagnosticSignature(row);
            const time = Date.parse(row.at);
            if (seenIds.has(row.id) || (seenSignatures.has(signature) && seenSignatures.get(signature) - time < 5 * 60 * 1000)) continue;
            const entry = { id: row.id, at: row.at, category: row.category, tone: row.tone, message: String(row.message).slice(0, 180), meta: row.meta || {} };
            if (new Blob([JSON.stringify(entry)]).size > 4096) {
              // Drop oversized details, not the warning or its most useful triage fields.
              entry.meta = Object.fromEntries(['cause', 'causeLabel', 'page', 'status', 'dedupeKey', 'heapPercent', 'stallMs', 'dataCount', 'error', 'errorName']
                .filter(key => ['string', 'number', 'boolean'].includes(typeof row.meta?.[key]))
                .map(key => [key, typeof row.meta[key] === 'string' ? row.meta[key].slice(0, 180) : row.meta[key]]));
            }
            const added = new Blob([JSON.stringify(entry)]).size + (result.length ? 1 : 0);
            if (bytes + added > RUNTIME_DIAGNOSTIC_BYTE_LIMIT || result.length >= RUNTIME_DIAGNOSTIC_LIMIT) break;
            seenIds.add(row.id);
            seenSignatures.set(signature, time);
            result.push(entry);
            bytes += added;
          }
          return result;
        },
        newerCalendarSyncReport(saved, incoming) {
          return incoming && (!saved || String(incoming.syncedAt) >= String(saved.syncedAt)) ? incoming : saved;
        },
        localDiagnosticStore(mode, operation) {
          return this.withDeviceStores('momohair-local-diagnostics', ['records'], mode,
            tx => operation(tx.objectStore('records'), tx), { openMs: 3000, transactionMs: 3000 });
        },
        initializeLocalDiagnostics() {
          return Promise.all(Object.keys(LOCAL_DIAGNOSTIC_KEYS).map(id => this.queueLocalDiagnosticRecord(id)));
        },
        queueLocalDiagnosticRecord(id, incoming = null) {
          const task = localDiagnosticQueues[id].then(() => this.saveLocalDiagnosticRecord(id, incoming));
          localDiagnosticQueues[id] = task.catch(() => {});
          return task;
        },
        async saveLocalDiagnosticRecord(id, incoming) {
          const key = LOCAL_DIAGNOSTIC_KEYS[id];
          let raw = null;
          let legacy = null;
          try {
            raw = localStorage.getItem(key);
            const parsed = safeParse(raw, null);
            legacy = id === 'calendar' ? this.compactCalendarSyncReport(parsed) : (Array.isArray(parsed) ? parsed : null);
          } catch (_) {}
          const combined = (saved, added) => id === 'calendar' ? this.newerCalendarSyncReport(saved, added) : this.compactRuntimeDiagnostics(saved, added);
          if (this.localDiagnosticUsage[id].unavailable) {
            const inMemory = id === 'calendar' ? this.syncReport : this.runtimeDiagnostics;
            if (id === 'calendar' ? inMemory : inMemory.length) incoming = combined(inMemory, incoming);
          }
          const reflect = data => {
            if (id === 'calendar') {
              this.syncReport = this.newerCalendarSyncReport(data, this.syncReport);
              if (!this.lastSyncTime && this.syncReport?.syncedAt) {
                this.lastSyncTime = new Date(this.syncReport.syncedAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
              }
            } else this.runtimeDiagnostics = combined(data, this.runtimeDiagnostics);
          };
          try {
            if (legacy) reflect(combined(legacy, incoming));
            let written;
            const record = await this.localDiagnosticStore(incoming || legacy ? 'readwrite' : 'readonly', (store, tx) => {
              const request = store.get(id);
              if (incoming || legacy) request.onsuccess = () => {
                try {
                  const saved = request.result;
                  const data = combined(combined(legacy, saved?.data), incoming);
                  const legacyBytes = legacy ? new Blob([key, raw]).size : (saved?.legacyBytes || 0);
                  const next = { id, data, legacyBytes };
                  const json = JSON.stringify(next);
                  if (JSON.stringify(saved) !== json) {
                    written = JSON.parse(json); // Convert Vue proxies to plain data for IndexedDB.
                    store.put(written);
                  }
                } catch (_) { tx.abort(); }
              };
              return request;
            });
            let current = written || record;
            if (legacy) {
              // Keep the original unless we can verify the committed record, and never delete a newer legacy write.
              const verified = await this.localDiagnosticStore('readonly', store => store.get(id));
              if (verified && JSON.stringify(verified) === JSON.stringify(current) && localStorage.getItem(key) === raw) {
                localStorage.removeItem(key);
                if (this.safetyReport) {
                  const storageBreakdown = this.measureLocalStorage();
                  this.safetyReport = { ...this.safetyReport, storageBreakdown, storageBytes: storageBreakdown.totalBytes };
                }
              }
              current = verified || current;
            }
            reflect(current?.data);
            this.localDiagnosticUsage[id] = {
              independentBytes: current ? new Blob([JSON.stringify(current)]).size : 0,
              legacyBytes: current?.legacyBytes || 0,
              legacyRetained: localStorage.getItem(key) !== null
            };
          } catch (_) {
            // Optional history may stay in this page's memory. Never retry it into the accounting storage.
            this.localDiagnosticUsage[id] = { unavailable: true, legacyRetained: raw !== null };
          }
        },
        recordRuntimeDiagnostic(category, tone, message, meta = {}) {
          if (!['warning', 'error'].includes(tone) && meta.cause !== 'unclean_shutdown') return null;
          const entry = {
            id: this.generateStableId('diag'),
            at: new Date().toISOString(),
            category: ['startup', 'sync', 'update', 'performance', 'memory', 'error'].includes(category) ? category : 'error',
            tone: ['ok', 'info', 'warning', 'error'].includes(tone) ? tone : 'info',
            message: String(message || '').slice(0, 180),
            meta: this.captureRuntimeContext(meta)
          };
          const signature = this.runtimeDiagnosticSignature(entry);
          if (this.runtimeDiagnostics.some(row => Date.parse(entry.at) - Date.parse(row.at) < 5 * 60 * 1000 &&
              this.runtimeDiagnosticSignature(row) === signature)) return null;
          this.runtimeDiagnostics = this.compactRuntimeDiagnostics([entry], this.runtimeDiagnostics);
          this.queueLocalDiagnosticRecord('runtime', [entry]);
          return entry;
        },
        recordRuntimeAnomaly(category, tone, message, meta = {}, cooldownMs = 60000) {
          const now = Date.now();
          const dedupeKey = String(meta.dedupeKey || `${category}:${message}`).slice(0, 120);
          const previousAt = Number(this.runtimeLastAnomalyAt?.[dedupeKey]) || 0;
          if (previousAt && now - previousAt < Math.max(1000, Number(cooldownMs) || 0)) return null;
          this.runtimeLastAnomalyAt = { ...(this.runtimeLastAnomalyAt || {}), [dedupeKey]: now };
          const entry = this.recordRuntimeDiagnostic(category, tone, message, { ...meta, dedupeKey });
          if (this.runtimeSessionState && entry) {
            this.runtimeSessionState = {
              ...this.runtimeSessionState,
              lastAnomaly: { at: entry.at, category: entry.category, tone: entry.tone, message: entry.message, meta: entry.meta }
            };
            try { localStorage.setItem(this.runtimeSessionStorageKey(), JSON.stringify(this.runtimeSessionState)); }
            catch (_) {}
          }
          return entry;
        },
        runtimeDiagnosticLabel(category) {
          return {
            startup: '啟動',
            sync: '同步',
            update: 'App 更新',
            performance: '網頁卡頓',
            memory: '記憶體',
            error: '程式錯誤'
          }[category] || '系統';
        },
        recordCloudSyncFailure(operation, error, meta = {}) {
          return this.recordRuntimeAnomaly('sync', 'error', `${operation}失敗，本機資料已保留`, {
            syncTarget: 'supabase',
            operation,
            error: String(error?.message || error || '未知錯誤').slice(0, 500),
            errorName: error?.name || null,
            status: Number(error?.status) || Number(error?.code) || null,
            stack: String(error?.stack || '').slice(0, 1200),
            cause: 'cloud_sync',
            causeLabel: 'Supabase 雲端同步',
            dedupeKey: `cloud:${operation}:${String(error?.message || error).slice(0, 80)}`,
            ...meta
          }, 60000);
        },
        runtimeDiagnosticMetaText(row = {}) {
          const meta = row.meta || {};
          const pieces = [];
          if (meta.causeLabel) pieces.push(`可能原因：${meta.causeLabel}`);
          if (Number(meta.stallMs) > 0) pieces.push(`卡頓 ${(Number(meta.stallMs) / 1000).toFixed(1)} 秒`);
          if (meta.heapPercent !== null && meta.heapPercent !== undefined && Number.isFinite(Number(meta.heapPercent))) {
            pieces.push(`記憶體 ${Number(meta.heapPercent)}%`);
          }
          if (meta.status) pieces.push(`狀態 ${meta.status}`);
          if (meta.page) pieces.push(`頁面 ${meta.page}`);
          if (Number(meta.dataCount) >= 0) pieces.push(`資料 ${Number(meta.dataCount)} 筆`);
          return pieces.slice(0, 5).join(' · ');
        },
        runtimeSessionStorageKey() {
          // A single synchronous checkpoint helps identify an abrupt tab crash on the next launch.
          return 'momo_runtime_session';
        },
        beginRuntimeSession() {
          const previous = safeParse(localStorage.getItem(this.runtimeSessionStorageKey()), null);
          const previousState = MomoCore.evaluatePreviousRuntimeSession(previous);
          const navigationType = performance.getEntriesByType?.('navigation')?.[0]?.type || 'navigate';
          this.runtimeSessionId = this.generateStableId('session');
          const now = new Date().toISOString();
          this.runtimeSessionState = {
            id: this.runtimeSessionId,
            startedAt: now,
            lastHeartbeatAt: now,
            closedCleanly: false,
            lastSnapshot: this.captureRuntimeContext({ cause: 'session_start', causeLabel: 'App 啟動' })
          };
          this.persistRuntimeSession();
          if (previousState.unclean) {
            const reloaded = navigationType === 'reload';
            this.recordRuntimeDiagnostic('startup', reloaded ? 'info' : 'warning', reloaded
              ? '上次頁面重新載入，已保留重新載入前最後狀態'
              : '上次頁面可能異常關閉，已保留崩潰前最後狀態', {
              ...(previous?.lastSnapshot || {}),
              previousSessionId: previous?.id || null,
              previousAnomaly: previous?.lastAnomaly || null,
              lastHeartbeatAt: previous?.lastHeartbeatAt || null,
              uncleanAgeSeconds: Math.round((previousState.ageMs || 0) / 1000),
              navigationType,
              cause: 'unclean_shutdown',
              causeLabel: reloaded ? '瀏覽器重新載入' : '分頁崩潰、記憶體不足或強制關閉',
              dedupeKey: `unclean:${previous?.id || previous?.startedAt || 'unknown'}`
            });
          }
        },
        persistRuntimeSession(extra = {}) {
          if (!this.runtimeSessionState) return;
          const now = new Date().toISOString();
          this.runtimeSessionState = {
            ...this.runtimeSessionState,
            ...extra,
            lastHeartbeatAt: now,
            lastSnapshot: this.captureRuntimeContext(extra.lastSnapshot || {})
          };
          try { localStorage.setItem(this.runtimeSessionStorageKey(), JSON.stringify(this.runtimeSessionState)); }
          catch (_) {}
        },
        closeRuntimeSession(reason = 'pagehide') {
          if (!this.runtimeSessionState) return;
          this.runtimeSessionState = {
            ...this.runtimeSessionState,
            closedCleanly: true,
            endedAt: new Date().toISOString(),
            endReason: reason,
            lastSnapshot: this.captureRuntimeContext({ cause: 'clean_shutdown', causeLabel: '正常關閉頁面' })
          };
          try { localStorage.setItem(this.runtimeSessionStorageKey(), JSON.stringify(this.runtimeSessionState)); }
          catch (_) {}
        },
        sampleRuntimeMemory({ record = true } = {}) {
          const now = Date.now();
          const current = this.readRuntimeMemory();
          const previous = this.runtimeHealthSample || {};
          const sample = MomoCore.classifyMemoryPressure({
            ...current,
            previousUsedBytes: previous.usedBytes,
            elapsedMs: previous.sampledAt ? now - previous.sampledAt : 0
          });
          this.runtimeHealthSample = { ...sample, totalBytes: current.totalBytes, sampledAt: now };
          if (record && ['warning', 'error'].includes(sample.severity)) {
            const rapidlyGrowing = String(sample.reason).startsWith('rapid_growth');
            this.recordRuntimeAnomaly(
              'memory',
              sample.severity,
              rapidlyGrowing ? '記憶體在短時間內快速增加' : `網頁記憶體使用已達 ${sample.percent || 0}%`,
              {
                heapUsedBytes: sample.usedBytes,
                heapLimitBytes: sample.limitBytes,
                heapPercent: sample.percent,
                growthBytes: sample.growthBytes,
                memoryReason: sample.reason,
                dedupeKey: 'memory_pressure'
              },
              5 * 60 * 1000
            );
          }
          return this.runtimeHealthSample;
        },
        runRuntimeHeartbeat() {
          const now = performance.now();
          const lagMs = this.runtimeMonitorExpectedAt ? Math.max(0, now - this.runtimeMonitorExpectedAt) : 0;
          const stall = MomoCore.classifyMainThreadStall(lagMs, { visible: !document.hidden });
          this.runtimeMonitorTick += 1;
          if (stall.detected) {
            this.recordRuntimeAnomaly('performance', stall.severity, `網頁主畫面曾卡住約 ${(stall.lagMs / 1000).toFixed(1)} 秒`, {
              stallMs: Math.round(stall.lagMs),
              monitor: 'heartbeat',
              dedupeKey: 'main_thread_stall'
            }, 60000);
          }
          if (this.runtimeMonitorTick % 6 === 0) this.sampleRuntimeMemory({ record: true });
          if (this.runtimeMonitorTick % 3 === 0) this.persistRuntimeSession();
          this.runtimeMonitorExpectedAt = performance.now() + 5000;
          this.runtimeMonitorTimer = setTimeout(() => this.runRuntimeHeartbeat(), 5000);
        },
        startRuntimeMonitoring() {
          if (this.runtimeMonitorTimer) return;
          this.runtimeMonitorStartedAt = new Date().toISOString();
          this.beginRuntimeSession();
          this.sampleRuntimeMemory({ record: true });

          this.runtimeErrorHandler = event => {
            const target = event?.target;
            const resourceUrl = target && target !== window ? (target.currentSrc || target.src || target.href || '') : '';
            const rawMessage = String(event?.message || (resourceUrl ? `資源載入失敗：${resourceUrl}` : '瀏覽器回報未知錯誤'));
            const memoryError = /out of memory|not enough memory|allocation failed|memory limit/i.test(rawMessage);
            this.recordRuntimeAnomaly(memoryError ? 'memory' : 'error', 'error', memoryError ? '瀏覽器回報記憶體不足' : rawMessage, {
              errorName: event?.error?.name || null,
              filename: event?.filename || resourceUrl || null,
              line: Number(event?.lineno) || null,
              column: Number(event?.colno) || null,
              stack: String(event?.error?.stack || '').slice(0, 1200),
              dedupeKey: `${memoryError ? 'oom' : 'window_error'}:${rawMessage.slice(0, 80)}`
            }, 60000);
          };
          this.runtimeRejectionHandler = event => {
            const reason = event?.reason;
            const message = String(reason?.message || reason || '未處理的非同步錯誤');
            const memoryError = /out of memory|not enough memory|allocation failed|memory limit/i.test(message);
            this.recordRuntimeAnomaly(memoryError ? 'memory' : 'error', 'error', memoryError ? '非同步工作發生記憶體不足' : message, {
              errorName: reason?.name || null,
              stack: String(reason?.stack || '').slice(0, 1200),
              dedupeKey: `${memoryError ? 'oom_rejection' : 'promise_rejection'}:${message.slice(0, 80)}`
            }, 60000);
          };
          this.runtimeVisibilityHandler = () => {
            this.runtimeMonitorExpectedAt = performance.now() + 5000;
            if (!document.hidden) {
              this.persistRuntimeSession({ closedCleanly: false });
              if (this.cloudPendingWrite) {
                if (!this.cloudSyncTimer && !this.cloudUploadRetryTimer) this.retryDeviceCloudSync();
              } else this.checkRemoteVersions();
              this.scheduleRowDeletionSync();
              this.scheduleCloudBackupWork();
            }
          };
          this.runtimePageHideHandler = () => this.closeRuntimeSession('pagehide');
          this.runtimePageShowHandler = () => this.persistRuntimeSession({ closedCleanly: false, endedAt: null, endReason: null });
          this.runtimeMemoryPressureHandler = () => {
            const sample = this.sampleRuntimeMemory({ record: false });
            this.recordRuntimeAnomaly('memory', 'error', '瀏覽器發出記憶體壓力警告', {
              heapPercent: sample.percent,
              dedupeKey: 'browser_memory_pressure'
            }, 5 * 60 * 1000);
          };
          window.addEventListener('error', this.runtimeErrorHandler, true);
          window.addEventListener('unhandledrejection', this.runtimeRejectionHandler);
          document.addEventListener('visibilitychange', this.runtimeVisibilityHandler);
          window.addEventListener('pagehide', this.runtimePageHideHandler);
          window.addEventListener('beforeunload', this.runtimePageHideHandler);
          window.addEventListener('pageshow', this.runtimePageShowHandler);
          window.addEventListener('memorypressure', this.runtimeMemoryPressureHandler);

          if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
            try {
              this.runtimeLongTaskStats = { windowStartedAt: Date.now(), count: 0, totalMs: 0, maxMs: 0 };
              this.runtimeLongTaskObserver = new PerformanceObserver(list => {
                const now = Date.now();
                if (!this.runtimeLongTaskStats || now - this.runtimeLongTaskStats.windowStartedAt > 30000) {
                  this.runtimeLongTaskStats = { windowStartedAt: now, count: 0, totalMs: 0, maxMs: 0 };
                }
                list.getEntries().forEach(entry => {
                  this.runtimeLongTaskStats.count += 1;
                  this.runtimeLongTaskStats.totalMs += Number(entry.duration) || 0;
                  this.runtimeLongTaskStats.maxMs = Math.max(this.runtimeLongTaskStats.maxMs, Number(entry.duration) || 0);
                });
                const stats = this.runtimeLongTaskStats;
                if (!document.hidden && (stats.maxMs >= 1200 || stats.totalMs >= 2500)) {
                  this.recordRuntimeAnomaly('performance', stats.maxMs >= 5000 ? 'error' : 'warning', '網頁在短時間內執行過多工作', {
                    stallMs: Math.round(stats.maxMs),
                    longTaskCount: stats.count,
                    longTaskTotalMs: Math.round(stats.totalMs),
                    monitor: 'longtask',
                    dedupeKey: 'main_thread_stall'
                  }, 60000);
                  this.runtimeLongTaskStats = { windowStartedAt: now, count: 0, totalMs: 0, maxMs: 0 };
                }
              });
              this.runtimeLongTaskObserver.observe({ type: 'longtask', buffered: false });
            } catch (error) {
              this.runtimeLongTaskObserver = null;
            }
          }
          this.runtimeMonitorExpectedAt = performance.now() + 5000;
          this.runtimeMonitorTimer = setTimeout(() => this.runRuntimeHeartbeat(), 5000);
        },
        stopRuntimeMonitoring() {
          if (this.runtimeMonitorTimer) clearTimeout(this.runtimeMonitorTimer);
          this.runtimeMonitorTimer = null;
          if (this.runtimeLongTaskObserver) this.runtimeLongTaskObserver.disconnect();
          this.runtimeLongTaskObserver = null;
          if (this.runtimeErrorHandler) window.removeEventListener('error', this.runtimeErrorHandler, true);
          if (this.runtimeRejectionHandler) window.removeEventListener('unhandledrejection', this.runtimeRejectionHandler);
          if (this.runtimeVisibilityHandler) document.removeEventListener('visibilitychange', this.runtimeVisibilityHandler);
          if (this.runtimePageHideHandler) window.removeEventListener('pagehide', this.runtimePageHideHandler);
          if (this.runtimePageHideHandler) window.removeEventListener('beforeunload', this.runtimePageHideHandler);
          if (this.runtimePageShowHandler) window.removeEventListener('pageshow', this.runtimePageShowHandler);
          if (this.runtimeMemoryPressureHandler) window.removeEventListener('memorypressure', this.runtimeMemoryPressureHandler);
          this.closeRuntimeSession('app_unmount');
        },
        async runRuntimeMonitorCheck(showResult = true) {
          const sample = this.sampleRuntimeMemory({ record: true });
          let storage = null;
          try {
            if (navigator.storage?.estimate) {
              const estimate = await navigator.storage.estimate();
              storage = { usageBytes: Number(estimate.usage) || 0, quotaBytes: Number(estimate.quota) || 0 };
            }
          } catch (_) {}
          this.persistRuntimeSession({ lastSnapshot: { storage } });
          if (showResult) {
            const message = sample.severity === 'error'
              ? `記憶體使用 ${sample.percent || 0}%，建議先關閉其他分頁`
              : sample.severity === 'warning'
                ? `記憶體使用 ${sample.percent || 0}%，系統會持續觀察`
                : sample.supported
                  ? `監控正常，記憶體使用 ${sample.percent || 0}%`
                  : '監控正常；此瀏覽器不提供記憶體百分比';
            this.showToast(message, sample.severity === 'error' ? 'error' : sample.severity === 'warning' ? 'warning' : 'success', 7000);
          }
          return { sample, storage };
        },
        async exportRuntimeDiagnostics() {
          const current = await this.runRuntimeMonitorCheck(false);
          const report = {
            reportVersion: 1,
            generatedAt: new Date().toISOString(),
            appVersion: this.appVersion,
            environment: {
              userAgent: navigator.userAgent,
              language: navigator.language,
              deviceMemoryGb: Number(navigator.deviceMemory) || null,
              hardwareConcurrency: Number(navigator.hardwareConcurrency) || null,
              viewport: { width: window.innerWidth, height: window.innerHeight },
              standalone: this.isStandalone
            },
            current: this.captureRuntimeContext({ storage: current.storage }),
            session: this.runtimeSessionState,
            diagnostics: this.runtimeDiagnosticRows
          };
          const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `MOMO系統診斷_${new Date().toLocaleDateString('sv-SE')}.json`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
          this.recordRuntimeDiagnostic('startup', 'info', '已匯出系統診斷報告', { cause: 'manual_export', causeLabel: '手動匯出診斷' });
          this.showToast('系統診斷報告已下載；不包含業績明細、顧客清單或登入資料');
        },
        makeOperationLog(action, label, detail = '', meta = {}) {
          const loggedWrite = ['order_create','order_correction','expense_create','expense_update','inventory_create','inventory_update'].includes(action);
          return {
            id: this.generateStableId('log'),
            at: new Date().toISOString(),
            action,
            label,
            detail: String(detail || ''),
            meta: loggedWrite ? { ...meta, syncOwnerId: this.authUser?.id || this.rowDeletionOwner?.() || null } : meta
          };
        },
        recordOperation(action, label, detail = '', meta = {}) {
          const log = this.makeOperationLog(action, label, detail, meta);
          this.operationLogs = [log, ...(Array.isArray(this.operationLogs) ? this.operationLogs : [])].slice(0, 300);
          localStorage.setItem('momo_operation_logs', JSON.stringify(this.operationLogs));
          return log;
        },
        backupReasonLabel(reason = 'manual') {
          const labels = {
            manual: '手動快照',
            closeout: '打烊後快照',
            locked_correction: '鎖帳更正單',
            locked_delete_correction: '鎖帳刪除沖銷',
            prepaid_reversal: '儲值沖銷',
            monthly_settlement: '月結匯出',
            backup_import: '匯入還原',
            pre_restore: '還原前保護',
            pre_cloud_replace: '雲端覆蓋前保護',
            pre_cloud_connect: '連接雲端前保護',
            service_config: '價目表更新',
            cloud_restore: '雲端備份還原'
          };
          return labels[reason] || reason || '系統快照';
        },
        runLocalSnapshotTask(work) {
          const run = localSnapshotQueue.then(async () => {
            this.localSnapshotBusy = true;
            try { return await work(); }
            finally { this.localSnapshotBusy = false; }
          });
          localSnapshotQueue = run.catch(() => {});
          return run;
        },
        localSnapshotStore(mode, operation) {
          return this.withDeviceStores('momohair-local-snapshots', LOCAL_SNAPSHOT_STORES, mode,
            tx => operation(tx.objectStore('metadata'), tx.objectStore('payloads')));
        },
        validLocalSnapshot(snapshot) {
          return typeof snapshot?.id === 'string' && snapshot.id && typeof snapshot.createdAt === 'string'
            && snapshot.createdAt && snapshot.payload && typeof snapshot.payload === 'object' && !Array.isArray(snapshot.payload);
        },
        async saveVerifiedLocalSnapshot(snapshot, payloadJson = undefined) {
          if (!this.validLocalSnapshot(snapshot)) throw new Error('快照格式不完整');
          const { payload, ...metadata } = snapshot;
          const json = payloadJson ?? JSON.stringify(payload);
          const [storedMetadata, storedPayload] = await this.localSnapshotStore('readonly',
            (meta, data) => [meta.get(snapshot.id), data.get(snapshot.id)]);
          if (!storedMetadata && !storedPayload) {
            try {
              await this.localSnapshotStore('readwrite', (meta, data) =>
                [meta.add(metadata), data.add({ id: snapshot.id, json })]);
            } catch (error) {
              // A second tab may already have committed the very same migration.
              if (error?.name !== 'ConstraintError') throw error;
            }
          }
          const [verifiedMeta, verifiedPayload] = await this.localSnapshotStore('readonly',
            (meta, data) => [meta.get(snapshot.id), data.get(snapshot.id)]);
          if (JSON.stringify(verifiedMeta) !== JSON.stringify(metadata) || verifiedPayload?.json !== json)
            throw new Error('完整快照讀回驗證未通過');
          return metadata;
        },
        normalizeLegacyPreCloudBackup(legacy) {
          if (!legacy || typeof legacy !== 'object' || !Number.isFinite(Date.parse(legacy.createdAt))
            || !['orders', 'expenses', 'inventory', 'customers', 'prepaidLedger'].every(key => Array.isArray(legacy[key]))
            || !legacy.crmNotes || typeof legacy.crmNotes !== 'object' || Array.isArray(legacy.crmNotes)) {
            throw new Error('舊版雲端連線副本無法辨識，已保留原檔');
          }
          const { schemaVersion, createdAt, orders, expenses, inventory, customers, prepaidLedger,
            crmNotes, crmFormulas, closeoutRecords, servicesConfig, ...other } = legacy;
          return {
            ...other, schemaVersion, createdAt,
            momo_orders: orders, momo_expenses: expenses, momo_inventory: inventory, momo_customers: customers,
            momo_prepaidLedger: prepaidLedger, momo_crmNotes: crmNotes,
            momo_crmFormulas: crmFormulas, momo_closeoutRecords: closeoutRecords, momo_servicesConfig: servicesConfig
          };
        },
        legacyPreCloudSnapshot(key, raw) {
          const payload = safeParse(raw, null);
          const normalized = this.normalizeLegacyPreCloudBackup(payload);
          const createdAt = payload.createdAt;
          return {
            id: `precloud:${key}:${createdAt}`,
            reason: 'pre_cloud_connect', format: 'precloud-v1', sourceKey: key,
            createdAt, createdDate: String(createdAt).slice(0, 10), schemaVersion: payload.schemaVersion,
            counts: this.backupComparableCounts(normalized), sizeBytes: new Blob([raw]).size, payload
          };
        },
        async migratePreCloudBackups() {
          const keys = [];
          for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index);
            if (key?.startsWith(LEGACY_PRE_CLOUD_PREFIX)) keys.push(key);
          }
          const rows = [];
          let incomplete = false;
          for (const key of keys) {
            const raw = localStorage.getItem(key);
            if (raw === null) continue;
            let snapshot = null;
            try {
              snapshot = this.legacyPreCloudSnapshot(key, raw);
              const saved = await this.saveVerifiedLocalSnapshot(snapshot, raw);
              rows.push(saved);
              const latest = localStorage.getItem(key);
              if (latest === raw) localStorage.removeItem(key);
              else if (latest !== null) incomplete = true;
            } catch (_) {
              incomplete = true;
              if (snapshot) {
                const { payload, ...metadata } = snapshot;
                rows.push({ ...metadata, legacyLocal: true });
              }
            }
          }
          return { rows, incomplete };
        },
        refreshLocalBackupSnapshots() {
          return this.runLocalSnapshotTask(async () => {
            const raw = localStorage.getItem(LEGACY_LOCAL_SNAPSHOTS_KEY);
            const parsed = safeParse(raw, null);
            const legacy = Array.isArray(parsed) ? parsed : [];
            const valid = legacy.filter(snapshot => this.validLocalSnapshot(snapshot));
            let rows = this.backupSnapshots.filter(row => !row.legacyLocal);
            let preserveLegacy = Boolean(raw);
            try {
              rows = await this.localSnapshotStore('readonly', meta => meta.getAll());
              if (raw !== null) {
                if (!Array.isArray(parsed) || valid.length !== legacy.length || new Set(valid.map(row => row.id)).size !== valid.length)
                  throw new Error('仍有舊快照格式無法驗證');
                for (const snapshot of valid) await this.saveVerifiedLocalSnapshot(snapshot);
                rows = await this.localSnapshotStore('readonly', meta => meta.getAll());
                if (localStorage.getItem(LEGACY_LOCAL_SNAPSHOTS_KEY) === raw) {
                  // Only the now-redundant old storage copy is removed, never the backup itself.
                  localStorage.removeItem(LEGACY_LOCAL_SNAPSHOTS_KEY);
                  preserveLegacy = false;
                } else if (localStorage.getItem(LEGACY_LOCAL_SNAPSHOTS_KEY) !== null) {
                  throw new Error('另一個分頁有變更，保留全部舊快照');
                } else preserveLegacy = false;
              }
              this.localSnapshotIssue = '';
            } catch (error) {
              console.warn('Local snapshot migration skipped:', error);
              this.localSnapshotIssue = raw
                ? '舊快照仍已保留。獨立備份空間尚未完成驗證，可下載原快照或重新檢查。'
                : '暫時無法讀取本機快照。既有備份未刪除，可重新檢查。';
            }
            const byId = new Map(rows.map(row => [row.id, row]));
            if (preserveLegacy) for (const { payload, ...row } of valid) byId.set(row.id, { ...row, legacyLocal: true });
            const moved = await this.migratePreCloudBackups();
            for (const row of moved.rows) byId.set(row.id, row);
            if (moved.incomplete)
              this.localSnapshotIssue = '尚有舊版雲端連線副本未搬移，原檔已保留，可重新檢查。';
            this.backupSnapshots = markRaw([...byId.values()]);
            return !this.localSnapshotIssue;
          }).catch(error => {
            console.warn('Local snapshot list unavailable:', error);
            this.localSnapshotIssue = '暫時無法讀取本機快照，既有備份未刪除。';
            return false;
          });
        },
        async readLocalSnapshotPayload(snapshot) {
          if (!snapshot?.id) throw new Error('找不到快照');
          if (snapshot.legacyLocal) {
            if (snapshot.format === 'precloud-v1' && snapshot.sourceKey?.startsWith(LEGACY_PRE_CLOUD_PREFIX)) {
              const raw = localStorage.getItem(snapshot.sourceKey);
              if (raw !== null) {
                const source = this.legacyPreCloudSnapshot(snapshot.sourceKey, raw);
                if (source.id !== snapshot.id) throw new Error('原副本已變更，請先重新檢查');
                return this.normalizeLegacyPreCloudBackup(source.payload);
              }
            } else {
              const legacy = safeParse(localStorage.getItem(LEGACY_LOCAL_SNAPSHOTS_KEY), []);
              const match = Array.isArray(legacy) ? legacy.find(row => row?.id === snapshot.id) : null;
              if (this.validLocalSnapshot(match)) return match.payload;
            }
          }
          const record = await this.localSnapshotStore('readonly', (_, data) => data.get(snapshot.id));
          const payload = safeParse(record?.json, null);
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('找不到可讀的快照內容');
          return snapshot.format === 'precloud-v1' ? this.normalizeLegacyPreCloudBackup(payload) : payload;
        },
        async createLocalBackupSnapshot(reason = 'manual', { silent = false, force = true, sourceLogId = null } = {}) {
          if (!force && this.backupSnapshotRows[0]?.createdDate === new Date().toLocaleDateString('sv-SE')) return this.backupSnapshotRows[0];
          try {
            const createdAt = new Date().toISOString();
            const payload = this.buildBackupData();
            const json = JSON.stringify(payload);
            const integrity = this.runIntegrityCheck(false);
            const snapshot = {
              id: this.generateStableId('snap'),
              createdAt,
              createdDate: new Date().toLocaleDateString('sv-SE'),
              appVersion: this.appVersion,
              schemaVersion: this.dataSchemaVersion,
              reason,
              sourceLogId,
              counts: integrity.counts,
              integrityStatus: integrity.status,
              errorCount: integrity.errorCount,
              warningCount: integrity.warningCount,
              sizeBytes: new Blob([json]).size,
              payload
            };
            return await this.runLocalSnapshotTask(async () => {
              const metadata = await this.saveVerifiedLocalSnapshot(snapshot, json);
              this.backupSnapshots = markRaw([metadata, ...this.backupSnapshots.filter(row => row.id !== metadata.id)]);
              this.lastBackupAt = createdAt;
              try { localStorage.setItem('momo_last_backup_at', createdAt); } catch (_) {}
              this.runDataSafetyCheck(false);
              if (!silent) this.showToast(`${this.backupReasonLabel(reason)}已建立`);
              return metadata;
            });
          } catch (error) {
            console.warn('Local snapshot failed:', error);
            if (!this.localSnapshotIssue) this.localSnapshotIssue = '本機快照未能保存。舊快照已保留，可先下載 JSON 備份。';
            if (!silent) this.showToast('本機快照建立失敗，舊快照已保留；可先下載 JSON 備份', 'error', 7000);
            return null;
          }
        },
        async downloadBackupSnapshot(snapshot) {
          try {
            const payload = await this.readLocalSnapshotPayload(snapshot);
            this.downloadBackupFile(payload, `MOMO本機快照_${snapshot.createdDate || new Date().toLocaleDateString('sv-SE')}_${snapshot.reason || 'snapshot'}.json`);
            this.showToast('快照 JSON 已下載');
          } catch (error) {
            this.showToast(`無法下載本機快照：${error.message}`, 'error');
          }
        },
        async restoreBackupSnapshot(snapshot) {
          if (!snapshot?.id) return;
          this.deviceRecoveryError = '';
          let payload, moneyRows;
          try {
            payload=await this.readLocalSnapshotPayload(snapshot);
            moneyRows=this.restoreMoneyRows(this.validateDeviceBackup(payload).data);
          } catch(error) {
            this.deviceRecoveryError=error.message;
            this.showToast(error.message,'error');
            return;
          }
          this.showConfirm(`確定還原這份本機快照嗎？\n\n${this.formatBackupTime(snapshot.createdAt)} · ${this.backupReasonLabel(snapshot.reason)}\n\n系統會先保存這台裝置的保護副本，再還原本機帳目，不會上傳雲端。`, async () => {

            const servicesIncluded = await this.restoreBackupOnThisDevice(payload, 'local_snapshot_restore');
            this.activeTab = 'safety';
            const priceNote = servicesIncluded ? '' : '；沿用這台裝置原有價目表';
            this.showToast(`本機快照已還原；雲端同步已暫停${priceNote}`, 'success', 8000);
          }, { moneyRows, title: '還原本機快照', subtitle: '目前資料將由快照內容取代', tone: 'danger', confirmLabel: '確認還原', loadingLabel: '還原中…' });
        },
        deleteBackupSnapshot(snapshotId) {
          if (!snapshotId) return;
          const snapshot = this.backupSnapshots.find(item => item.id === snapshotId);
          this.showConfirm(`確定刪除這份本機快照嗎？\n\n${snapshot ? `${this.formatBackupTime(snapshot.createdAt)} · ${this.backupReasonLabel(snapshot.reason)}` : snapshotId}`, () => {
            return this.runLocalSnapshotTask(async () => {
              const legacyRaw = localStorage.getItem(LEGACY_LOCAL_SNAPSHOTS_KEY);
              const legacy = safeParse(legacyRaw, []);
              if (Array.isArray(legacy) && legacy.some(row => row?.id === snapshotId))
                throw new Error('這份是尚未搬移的舊快照，請先重新檢查備份空間。');
              await this.localSnapshotStore('readwrite', (meta, data) => [meta.delete(snapshotId), data.delete(snapshotId)]);
              this.backupSnapshots = markRaw(this.backupSnapshots.filter(item => item.id !== snapshotId));
              this.runDataSafetyCheck(false);
              this.showToast('本機快照已刪除');
            });
          }, { title: '刪除本機快照', subtitle: '刪除後無法從清單復原', tone: 'danger', confirmLabel: '刪除快照', loadingLabel: '刪除中…' });
        },
        normalizeCloudBackupRow(row = {}) {
          const counts = row.record_counts || row.counts || {};
          const integrity = row.integrity || {};
          const createdAt = row.created_at || row.createdAt || row.backup_date || row.backupDate || '';
          const backupDate = row.backup_date || row.backupDate || String(createdAt).slice(0, 10);
          const errorCount = Number(integrity.errorCount ?? integrity.error_count ?? row.errorCount ?? 0) || 0;
          const warningCount = Number(integrity.warningCount ?? integrity.warning_count ?? row.warningCount ?? 0) || 0;
          const integrityStatus = integrity.status || row.integrityStatus || (errorCount ? 'error' : warningCount ? 'warning' : 'ok');
          let sizeBytes = 0;
          try { if (row.payload) sizeBytes = new Blob([JSON.stringify(row.payload)]).size; }
          catch (error) { sizeBytes = 0; }
          return {
            id: row.id,
            backupDate,
            createdAt,
            schemaVersion: Number(row.schema_version ?? row.schemaVersion ?? this.dataSchemaVersion) || this.dataSchemaVersion,
            counts,
            integrity,
            integrityStatus,
            errorCount,
            warningCount,
            payload: row.payload || null,
            totalRecords: Object.values(counts).reduce((sum, value) => sum + (Number(value) || 0), 0),
            sizeBytes,
            sizeText: sizeBytes ? this.formatBytes(sizeBytes) : '雲端保存',
            tone: integrityStatus === 'error' ? 'error' : integrityStatus === 'warning' ? 'warn' : 'ok'
          };
        },
        persistCloudBackups(rows = [], { append = false } = {}) {
          const metadata = (Array.isArray(rows) ? rows : []).map(row => {
            const copy = { ...row };
            delete copy.payload;
            const detail = row.integrity || {};
            copy.integrity = { status: detail.status, errorCount: detail.errorCount ?? detail.error_count,
              warningCount: detail.warningCount ?? detail.warning_count, backup_kind: detail.backup_kind };
            return copy;
          });
          if (append) {
            const known = new Map(this.cloudBackups.map(row => [String(row.id), row]));
            metadata.forEach(row => known.set(String(row.id), row));
            this.cloudBackups = [...known.values()];
          } else this.cloudBackups = metadata;
          this.cloudBackupsLoadedAt = new Date().toISOString();
          try {
            localStorage.setItem('momo_cloud_backups', JSON.stringify(this.cloudBackups.slice(0, 8)));
            localStorage.setItem('momo_cloud_backups_loaded_at', this.cloudBackupsLoadedAt);
          } catch (_) { /* A full device must not turn a successful cloud read into a backup error. */ }
          const latest = this.cloudBackups
            .map(row => row.created_at || row.createdAt)
            .filter(Boolean)
            .sort()
            .pop();
          if (latest) {
            this.lastCloudBackupAt = latest;
            try { localStorage.setItem('momo_last_cloud_backup_at', latest); } catch (_) {}
          }
          return metadata;
        },
        async fetchCloudBackupList({ silent = true, refreshSafety = true, append = false } = {}) {
          if (!this.authUser || !this.authSession?.access_token) {
            this.cloudBackups = [];
            this.cloudBackupStatus = 'idle';
            if (!silent) this.showToast('請先登入雲端帳號', 'error');
            return [];
          }
          if (this.cloudBackupStatus === 'loading') return this.cloudBackupRows;
          if (append && !this.cloudBackupsNextId) return this.cloudBackupRows;
          const owner = this.authUser.id;
          const pageSize = 25;
          this.cloudBackupStatus = 'loading';
          this.cloudBackupError = '';
          try {
            const rows = await this.cloudRequest('data_backups', {
              query: [
                'select=id,backup_date,schema_version,record_counts,integrity,created_at',
                `owner_id=eq.${encodeURIComponent(owner)}`,
                'order=id.desc', `limit=${pageSize + 1}`,
                ...(append ? [`id=lt.${encodeURIComponent(this.cloudBackupsNextId)}`] : [])
              ].join('&')
            });
            if (this.authUser?.id !== owner) return [];
            if (!Array.isArray(rows)) throw new Error('雲端未回傳備份清單');
            const page = rows.slice(0, pageSize);
            this.cloudBackupsNextId = rows.length > pageSize ? page.at(-1)?.id : null;
            this.persistCloudBackups(page, { append });
            if (append) this.safetyShowAllCloudBackups = true;
            this.cloudBackupStatus = 'ready';
            if (refreshSafety) this.runDataSafetyCheck(false);
            if (!silent) {
              this.showToast(this.cloudBackups.length ? `已載入 ${this.cloudBackups.length} 份雲端備份` : '雲端目前沒有備份', this.cloudBackups.length ? 'success' : 'info');
            }
            return this.cloudBackupRows;
          } catch (error) {
            if (this.authUser?.id !== owner) return [];
            console.error('Cloud backup list failed:', error);
            this.cloudBackupStatus = 'error';
            this.cloudBackupError = error.message || '雲端備份清單讀取失敗';
            this.recordCloudSyncFailure('讀取雲端備份清單', error);
            if (refreshSafety) this.runDataSafetyCheck(false);
            if (!silent) this.showToast(`雲端備份讀取失敗：${this.cloudBackupError}`, 'error', 8000);
            return [];
          }
        },
        async fetchCloudBackupPayload(backup) {
          const row = this.normalizeCloudBackupRow(backup);
          if (row.payload) return row;
          if (!row.id && !row.backupDate) throw new Error('找不到雲端備份索引');
          const filters = [
            'select=id,backup_date,schema_version,payload,record_counts,integrity,created_at',
            `owner_id=eq.${encodeURIComponent(this.authUser.id)}`
          ];
          if (row.id) filters.push(`id=eq.${encodeURIComponent(row.id)}`);
          else filters.push(`backup_date=eq.${encodeURIComponent(row.backupDate)}`);
          filters.push('limit=1');
          const rows = await this.cloudRequest('data_backups', { query: filters.join('&') });
          const found = Array.isArray(rows) ? rows[0] : null;
          if (!found?.payload) throw new Error('雲端備份內容不存在');
          return this.normalizeCloudBackupRow(found);
        },
        async downloadCloudBackupSnapshot(backup) {
          if (!this.authUser || !this.authSession?.access_token) {
            this.showToast('請先登入雲端帳號', 'error');
            return;
          }
          try {
            const full = await this.fetchCloudBackupPayload(backup);
            this.downloadBackupFile(full.payload, `MOMO雲端備份_${full.backupDate || new Date().toLocaleDateString('sv-SE')}.json`);
            this.showToast('雲端備份 JSON 已下載');
          } catch (error) {
            this.showToast(`雲端備份下載失敗：${error.message}`, 'error', 8000);
          }
        },
        backupRestoreCountLabels() {
          return [
            { key: 'customers', label: '顧客' },
            { key: 'orders', label: '業績' },
            { key: 'prepaidLedger', label: '儲值帳本' },
            { key: 'expenses', label: '支出' },
            { key: 'inventory', label: '庫存' },
            { key: 'closeouts', label: '打烊紀錄' },
            { key: 'serviceConfigs', label: '價目表' },
            { key:'fixedRules',label:'固定支出設定（另行補回）' },
            { key: 'operationLogs', label: '操作紀錄' }
          ];
        },
        backupComparableCounts(data = null) {
          const source = data || this.buildBackupData();
          return {
            customers: Array.isArray(source.momo_customers) ? source.momo_customers.length : 0,
            orders: Array.isArray(source.momo_orders) ? source.momo_orders.length : 0,
            prepaidLedger: Array.isArray(source.momo_prepaidLedger) ? source.momo_prepaidLedger.length : 0,
            expenses: Array.isArray(source.momo_expenses) ? source.momo_expenses.length : 0,
            inventory: Array.isArray(source.momo_inventory) ? source.momo_inventory.length : 0,
            closeouts: source.momo_closeoutRecords ? Object.keys(source.momo_closeoutRecords || {}).length : 0,
            serviceConfigs: Array.isArray(source.momo_servicesConfig) ? source.momo_servicesConfig.length : 0,
            fixedRules:source.momo_fixedSettings?.rules?.length ?? null,
            operationLogs: Array.isArray(source.momo_operationLogs) ? source.momo_operationLogs.length : 0
          };
        },
        businessRestoreTotal(counts = {}) {
          return ['customers', 'orders', 'prepaidLedger', 'expenses', 'inventory']
            .reduce((sum, key) => sum + (Number(counts[key]) || 0), 0);
        },
        accountingRowsFrom(orders,today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'})) {
          const normalOrders = [];
          const calendarByOrderId = new Map();

          (orders || []).forEach(order => {
            if (!order || !this.isOrderActive(order)) return;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(order.date || '')) || String(order.date) > today) return;
            const externalId = order.source === 'google_calendar' && order.orderId
              ? String(order.orderId).trim().toLocaleLowerCase('zh-TW')
              : '';
            if (!externalId) {
              normalOrders.push(order);
              return;
            }
            const current = calendarByOrderId.get(externalId);
            const currentStamp = String(current?.lastSyncedAt || current?.updatedAt || current?.createdAt || '');
            const candidateStamp = String(order.lastSyncedAt || order.updatedAt || order.createdAt || '');
            if (!current || candidateStamp > currentStamp || (candidateStamp === currentStamp && String(order.id) < String(current.id))) {
              calendarByOrderId.set(externalId, order);
            }
          });
          return [...normalOrders, ...calendarByOrderId.values()];
        },
        marginText(revenue,expenses,net) {
          if(revenue<=0) return '—';
          return expenses===0 ? '待確認' : Math.round(net/revenue*100)+'%';
        },
        restoreAmounts(data) {
          const orders=this.accountingRowsFrom(data.momo_orders).filter(o=>o.customerName && !this.isBlockedSlot(o.customerName));
          const total=(rows,field)=>rows.reduce((sum,r)=>sum+(Number(r[field])||0),0);
          return {
            revenue:total(orders.filter(o=>o.paymentMethod!=='儲值進帳'),'amount'),
            expenses:total(data.momo_expenses,'amount'),
            prepaid:Array.isArray(data.momo_prepaidLedger)?total(data.momo_prepaidLedger,'signedAmount'):null
          };
        },
        restoreMoneyRows(data) {
          const local=this.restoreAmounts({momo_orders:this.orders,momo_expenses:this.expenses,momo_prepaidLedger:this.prepaidLedger});
          const backup=this.restoreAmounts(data);
          return Object.entries({revenue:'服務營業額',expenses:'已記支出',prepaid:'儲值餘額'}).map(([key,label])=>({
            key,label,local:local[key],backup:backup[key],
            delta:backup[key]==null ? null : backup[key]-local[key]
          }));
        },
        buildCloudRestorePreview(full = {}) {
          const localCounts = this.backupComparableCounts();
          const backupCounts = this.backupComparableCounts(full.payload || {});
          const labels = this.backupRestoreCountLabels();
          const rows = labels.map(item => {
            const local = Number(localCounts[item.key]) || 0;
            const backup = Number(backupCounts[item.key]) || 0;
            return {
              ...item,
              local,
              backup,
              delta: backup - local
            };
          });
          const warnings = [];
          const addWarning = (severity, code, message) => warnings.push({ severity, code, message });
          const localTotal = this.businessRestoreTotal(localCounts);
          const backupTotal = this.businessRestoreTotal(backupCounts);
          const validation = MomoCore.validateAndNormalizeBackupPayload(full.payload || {}, {
            currentSchemaVersion: this.dataSchemaVersion
          });
          if(backupCounts.fixedRules===null) addWarning('warning','fixed_missing','備份不含固定支出設定，保留現有設定。');
          validation.errors.forEach((message, index) => addWarning('error', `backup_invalid_${index + 1}`, message));
          validation.warnings.forEach((message, index) => addWarning('warning', `backup_warning_${index + 1}`, message));

          if ((Number(full.schemaVersion) || 1) < this.dataSchemaVersion) {
            addWarning('warning', 'schema_old', `這份備份 schema v${full.schemaVersion || 1} 低於目前 v${this.dataSchemaVersion}，還原後會用相容模式載入。`);
          }
          if (!Array.isArray(full.payload?.momo_servicesConfig)) {
            addWarning('warning', 'service_config_missing', '這份備份不含價目表；還原後會保留目前價目表。');
          }
          if (localTotal >= 20 && backupTotal > 0 && backupTotal < Math.floor(localTotal * 0.9)) {
            addWarning('warning', 'business_total_drop', `備份業務資料 ${backupTotal} 筆，低於目前 ${localTotal} 筆，請確認是否要回到較舊狀態。`);
          }
          rows
            .filter(row => ['customers', 'orders', 'prepaidLedger', 'expenses'].includes(row.key))
            .forEach(row => {
              if (row.local >= 20 && row.backup <= row.local - 5 && row.backup < Math.floor(row.local * 0.85)) {
                addWarning('warning', `${row.key}_drop`, `${row.label}將從 ${row.local} 筆變成 ${row.backup} 筆。`);
              }
            });
          if (!full.payload?.momo_orders || !full.payload?.momo_customers) {
            addWarning('error', 'required_payload_missing', '備份內容缺少業績或顧客資料，不建議還原。');
          }

          const errorCount = warnings.filter(item => item.severity === 'error').length;
          const warningCount = warnings.length - errorCount;
          return {
            localCounts,
            backupCounts,
            moneyRows: validation.ok ? this.restoreMoneyRows(validation.data) : [],
            rows,
            warnings,
            riskTone: errorCount ? 'error' : warningCount ? 'warn' : 'ok',
            riskLabel: errorCount ? `${errorCount} 個高風險` : warningCount ? `${warningCount} 個提醒` : '差異正常',
            localTotal,
            backupTotal
          };
        },
        restoreDiffText(delta) {
          const value = Number(delta) || 0;
          if (!value) return '0';
          return `${value > 0 ? '+' : ''}${this.formatNumber(value)}`;
        },
        restoreCountSummary(counts = {}) {
          return `顧客 ${this.formatNumber(counts.customers)}、業績 ${this.formatNumber(counts.orders)}、儲值 ${this.formatNumber(counts.prepaidLedger)}、支出 ${this.formatNumber(counts.expenses)}、庫存 ${this.formatNumber(counts.inventory)}、固定支出設定 ${counts.fixedRules==null?'未包含':counts.fixedRules+' 筆（另行補回）'}`;
        },
        closeCloudRestoreModal() {
          if (this.cloudBackupStatus === 'restoring') return;
          this.showCloudRestoreModal = false;
          this.cloudRestoreDraft = null;
          this.cloudRestoreConfirmText = '';
          this.cloudRestorePreviewLoading = false;
        },
        async restoreCloudBackupSnapshot(backup) {
          const row = this.normalizeCloudBackupRow(backup);
          if (!row.id && !row.backupDate) {
            this.showToast('找不到雲端備份資料', 'error');
            return;
          }
          if (!this.authUser || !this.authSession?.access_token) {
            this.showToast('請先登入雲端帳號', 'error');
            return;
          }
          this.cloudRestorePreviewLoading = true;
          this.cloudBackupRestoringId = row.id;
          this.cloudBackupError = '';
          try {
            const full = await this.fetchCloudBackupPayload(row);
            this.cloudRestoreDraft = {
              backup: full,
              preview: this.buildCloudRestorePreview(full)
            };
            this.cloudRestoreConfirmText = '';
            this.showCloudRestoreModal = true;
          } catch (error) {
            console.error('Cloud backup preview failed:', error);
            this.cloudBackupError = error.message || '雲端備份差異預覽失敗';
            this.runDataSafetyCheck(false);
            this.showToast(`雲端備份差異預覽失敗：${this.cloudBackupError}`, 'error', 9000);
          } finally {
            this.cloudRestorePreviewLoading = false;
            this.cloudBackupRestoringId = null;
          }
        },
        async confirmCloudBackupRestore() {
          if (this.deviceRecoveryBusy) return;
          const full = this.cloudRestoreDraft?.backup;
          const preview = this.cloudRestoreDraft?.preview;
          if (!full?.payload) {
            this.showToast('找不到可還原的雲端備份內容', 'error');
            return;
          }
          if (!this.cloudRestoreReadyToConfirm) {
            this.showToast(`請輸入備份日期 ${full.backupDate} 才能還原`, 'error', 6000);
            return;
          }
          this.cloudBackupStatus = 'restoring';
          this.cloudBackupRestoringId = full.id;
          this.cloudBackupError = '';
          try {
            const beforeCounts = this.backupComparableCounts();
            const servicesIncluded = await this.restoreBackupOnThisDevice(full.payload, 'cloud_backup_restore');
            const afterCounts = this.backupComparableCounts();
            const integrity = this.runIntegrityCheck(false);
            const safety = this.runDataSafetyCheck(false);
            try { this.recordOperation(
              'device_cloud_backup_restored',
              '還原雲端備份',
              `${full.backupDate} · 還原後 ${this.restoreCountSummary(afterCounts)} · ${integrity.status === 'ok' ? '檢查正常' : `${integrity.errorCount} 錯誤、${integrity.warningCount} 提醒`}`,
              {
                backupId: full.id,
                backupDate: full.backupDate,
                schemaVersion: full.schemaVersion,
                servicesIncluded,
                beforeCounts,
                backupCounts: preview?.backupCounts || this.backupComparableCounts(full.payload),
                afterCounts,
                warnings: preview?.warnings || [],
                integrityStatus: integrity.status,
                safetyStatus: safety.status
              }
            ); } catch (error) {
              console.warn('Backup restored; local activity log could not be saved:', error);
            }
            this.activeTab = 'safety';
            this.showCloudRestoreModal = false;
            this.cloudRestoreDraft = null;
            this.cloudRestoreConfirmText = '';
            this.cloudBackupStatus = 'ready';
            this.runDataSafetyCheck(false);
            this.showToast(
              this.cloudRestorePending
                ? '雲端備份已還原到本機；同步已暫停，避免目前雲端資料覆蓋還原版本'
                : servicesIncluded
                  ? (integrity.status === 'ok' ? '雲端備份已還原，健康檢查正常' : '雲端備份已還原，請查看健康檢查提醒')
                  : '雲端備份已還原，但原備份不含價目表',
              this.cloudRestorePending ? 'warning' : (integrity.status === 'ok' && servicesIncluded ? 'success' : 'error'),
              10000
            );
            try {
              await this.fetchCloudBackupList({ silent: true });
            } catch (error) {
              console.warn('Post-restore backup list refresh skipped:', error);
            }
          } catch (error) {
            console.error('Cloud backup restore failed:', error);
            this.cloudBackupStatus = 'error';
            this.cloudBackupError = error.message || '雲端備份還原失敗';
            this.runDataSafetyCheck(false);
            this.showToast(`雲端備份還原失敗：${this.cloudBackupError}`, 'error', 9000);
          } finally {
            this.cloudBackupRestoringId = null;
          }
        },
        exportOperationLogCSV() {
          const headers = ['時間', '動作', '摘要', '細節'];
          const rows = (this.operationLogs || []).map(log => [
            this.formatDateTime(log.at),
            log.action,
            log.label,
            log.detail
          ]);
          this.downloadCSV(`MOMO操作紀錄_${new Date().toLocaleDateString('sv-SE')}.csv`, headers, rows);
          this.showToast('操作紀錄 CSV 已匯出');
        },
        isDateLocked(date) {
          return Boolean(date && this.closeoutRecords && this.closeoutRecords[date]);
        },
        lockMessage(date) {
          return `${date || '這一天'} 已完成打烊鎖帳；原始明細不可直接修改，請用更正單或反向沖銷補登。`;
        },
        assertDateUnlocked(date) {
          if (!this.isDateLocked(date)) return true;
          this.showToast(this.lockMessage(date), 'error', 7000);
          return false;
        },
        isCorrectionSlip(order = {}) {
          return MomoCore.isCorrectionSlip(order);
        },
        orderDraftNotice(order) {
          if (!this.orderDraftHasChanges(order)) return '編輯草稿：修改後不會立即寫入資料';
          return this.isDateLocked(order?.date)
            ? '已鎖帳：確認後會建立更正單，不修改原始明細'
            : '尚未儲存：確認後請按「儲存修正」';
        },
        rememberEditSnapshot(type, row) {
          if (!row?.id) return;
          const key = `${type}:${row.id}`;
          if (!this.editSnapshots[key]) this.editSnapshots[key] = JSON.parse(JSON.stringify(row));
        },
        clearEditSnapshot(type, row) {
          if (row?.id) delete this.editSnapshots[`${type}:${row.id}`];
        },
        restoreEditSnapshot(type, row) {
          const key = `${type}:${row?.id}`;
          const snapshot = this.editSnapshots[key];
          if (snapshot && row) Object.assign(row, JSON.parse(JSON.stringify(snapshot)));
          delete this.editSnapshots[key];
        },
        orderAuditFields() {
          return ['date', 'customerId', 'customerName', 'gender', 'serviceName', 'amount', 'paymentMethod', 'cashAmount', 'topupChannel', 'actualDurationMinutes', 'syncStatus'];
        },
        orderAuditFieldLabel(field) {
          return ({
            date: '日期',
            customerId: '顧客ID',
            customerName: '顧客',
            gender: '性別',
            serviceName: '服務',
            amount: '金額',
            paymentMethod: '付款',
            cashAmount: '現金付款',
            topupChannel: '儲值收款',
            actualDurationMinutes: '實際工時',
            syncStatus: '狀態'
          })[field] || field;
        },
        formatOrderAuditValue(field, value) {
          if (value === null || value === undefined || value === '') return '空白';
          if (field === 'amount' || field === 'cashAmount') return `NT$ ${this.formatNumber(value)}`;
          if (field === 'actualDurationMinutes') return `${this.formatNumber(value)} 分鐘`;
          if (field === 'customerId') return this.shortCustomerId(value);
          return String(value);
        },
        buildOrderCorrectionDetail(before = {}, after = {}, fields = []) {
          const title = `${after.date || before.date || ''} ${after.customerName || before.customerName || ''} ${after.serviceName || before.serviceName || ''}`.trim();
          const changes = fields.map(field => {
            const from = this.formatOrderAuditValue(field, before[field]);
            const to = this.formatOrderAuditValue(field, after[field]);
            return `${this.orderAuditFieldLabel(field)}：${from} → ${to}`;
          });
          return [title, ...changes].filter(Boolean).join('\n');
        },
        orderCorrectionLogs(orderId) {
          return (this.operationLogs || [])
            .filter(log => log?.meta?.orderId === orderId && ['order_correction', 'order_update', 'locked_order_time_update', 'locked_order_correction_slip', 'locked_order_correction_note', 'locked_order_delete_correction_slip'].includes(log.action))
            .slice(0, 3);
        },
        cloneOrderForDraft(order = {}) {
          return {
            id: order.id,
            date: order.date || new Date().toLocaleDateString('sv-SE'),
            customerId: order.customerId || '',
            customerName: order.customerName || '',
            gender: order.gender || '女',
            serviceName: order.serviceName || '',
            amount: Number(order.amount) || 0,
            paymentMethod: order.paymentMethod || '現金',
            cashAmount: order.cashAmount === null || order.cashAmount === undefined ? null : Number(order.cashAmount) || 0,
            topupChannel: order.topupChannel || (order.paymentMethod === '儲值進帳' ? '現金' : null),
            category: order.category || '',
            sourceEventId: order.sourceEventId || null,
            orderId: order.orderId || null,
            source: order.source || null,
            correctionSlip: Boolean(order.correctionSlip),
            correctionForOrderId: order.correctionForOrderId || null,
            correctionForDate: order.correctionForDate || null,
            correctionReason: order.correctionReason || '',
            calendarStart: order.calendarStart || null,
            calendarEnd: order.calendarEnd || null,
            calendarDurationMinutes: this.normalizeMinutes(order.calendarDurationMinutes),
            actualDurationMinutes: this.normalizeMinutes(order.actualDurationMinutes),
            pricingSource: order.pricingSource || null,
            pricingUnmatchedServices: Array.isArray(order.pricingUnmatchedServices) ? [...order.pricingUnmatchedServices] : [],
            serviceConfigUpdatedAt: order.serviceConfigUpdatedAt || null,
            syncStatus: order.syncStatus || 'active',
            createdAt: order.createdAt || null,
            lastSyncedAt: order.lastSyncedAt || null
          };
        },
        beginOrderDraft(order) {
          if (!order?.id) return null;
          if (!this.orderEditDrafts[order.id]) {
            this.orderEditDrafts = {
              ...this.orderEditDrafts,
              [order.id]: this.cloneOrderForDraft(order)
            };
          }
          return this.orderEditDrafts[order.id];
        },
        orderEditDraft(order) {
          return this.beginOrderDraft(order) || this.cloneOrderForDraft(order);
        },
        clearOrderDraft(orderId) {
          if (!orderId || !this.orderEditDrafts[orderId]) return;
          const next = { ...this.orderEditDrafts };
          delete next[orderId];
          this.orderEditDrafts = next;
        },
        cancelOrderDraft(order) {
          this.clearOrderDraft(order?.id);
          this.showToast('已取消本次修正', 'info');
        },
        orderDraftChangedFields(order) {
          const draft = this.orderEditDraft(order);
          return this.orderAuditFields().filter(field =>
            JSON.stringify(order?.[field] ?? null) !== JSON.stringify(draft?.[field] ?? null)
          );
        },
        orderDraftHasChanges(order) {
          return this.orderDraftChangedFields(order).length > 0;
        },
        selectOrderDraftCustomer(order) {
          const draft = this.orderEditDraft(order);
          const customer = this.customerMap[draft.customerId];
          if (!customer) return;
          draft.customerName = customer.name;
          draft.gender = customer.gender || draft.gender || '女';
        },
        normalizeOrderDraft(draft = {}) {
          const actualDurationMinutes = this.normalizeMinutes(draft.actualDurationMinutes);
          return {
            ...draft,
            serviceName: String(draft.serviceName || '').trim(),
            amount: Number(draft.amount) || 0,
            cashAmount: draft.paymentMethod === '現金＋儲值扣款' ? Number(draft.cashAmount) || 0 : null,
            topupChannel: draft.paymentMethod === '儲值進帳' ? (draft.topupChannel || '現金') : null,
            actualDurationMinutes,
            actualDurationSource: actualDurationMinutes ? 'manual' : null
          };
        },
        rejectMisclassifiedTopup(draft) {
          if (draft.paymentMethod === '儲值進帳' || !/^(儲值進帳|儲值入帳|儲值|充值|加值)$/.test(String(draft.serviceName || '').trim())) return false;
          this.showToast('儲值不能算入服務營收，請選「儲值進帳」再指定收款方式', 'error');
          return true;
        },
        validateOrderDraft(order, draft, options = {}) {
          if ((order?.paymentMethod !== draft.paymentMethod || order?.serviceName !== draft.serviceName)
              && this.rejectMisclassifiedTopup(draft)) return false;
          if (!options.allowLocked && (!this.assertDateUnlocked(order?.date) || !this.assertDateUnlocked(draft?.date))) return false;
          if (!(MomoCore.isDirectPayment(draft.paymentMethod) && !draft.customerId && draft.customerName?.trim()) && !this.customerMap[draft.customerId]) {
            this.showToast('請選擇有效顧客', 'error');
            return false;
          }
          if (!String(draft.serviceName || '').trim()) {
            this.showToast('請輸入服務內容', 'error');
            return false;
          }
          if ((Number(draft.amount) || 0) <= 0) {
            this.showToast('金額必須大於 0', 'error');
            return false;
          }
          if (draft.paymentMethod === '現金＋儲值扣款') {
            const cash = Number(draft.cashAmount) || 0;
            const amount = Number(draft.amount) || 0;
            if (cash <= 0 || cash >= amount) {
              this.showToast('混合付款的現金金額必須大於 0，且小於消費總額', 'error', 5000);
              return false;
            }
          }
          if (draft.paymentMethod === '儲值進帳' && !['現金', '轉帳'].includes(draft.topupChannel)) {
            this.showToast('請選擇儲值收款方式：現金或轉帳', 'error');
            return false;
          }
          if (draft.actualDurationMinutes !== null && draft.actualDurationMinutes !== '') {
            const minutes = Number(draft.actualDurationMinutes);
            if (!Number.isInteger(minutes) || minutes <= 0 || minutes > 1440) {
              this.showToast('實際工時請輸入 1～1440 的整數分鐘；不確定可留白', 'error', 6000);
              return false;
            }
          }
          return true;
        },
        orderMoneyVector(order = {}) {
          return MomoCore.orderMoneyVector(order);
        },
        orderCorrectionLinesFromVector(vector = {}, source = {}, suffix = '差額') {
          return MomoCore.orderCorrectionLinesFromVector(vector, source, suffix);
        },
        buildLockedOrderCorrectionLines(before = {}, after = {}) {
          return MomoCore.buildLockedOrderCorrectionLines(before, after);
        },
        createLockedOrderCorrectionSlip(order, draft) {
          this.selectOrderDraftCustomer(order);
          const before = JSON.parse(JSON.stringify(order));
          const normalizedDraft = this.normalizeOrderDraft(draft);
          const changed = this.orderAuditFields().filter(field =>
            JSON.stringify(before?.[field] ?? null) !== JSON.stringify(normalizedDraft?.[field] ?? null)
          );
          if (!changed.length) {
            this.clearOrderDraft(order.id);
            this.showToast('沒有需要建立更正單的變更', 'info');
            return true;
          }

          const detail = this.buildOrderCorrectionDetail(before, normalizedDraft, changed);
          const correctionDate = new Date().toLocaleDateString('sv-SE');
          if (this.isDateLocked(correctionDate)) {
            this.showToast(`${correctionDate} 也已打烊鎖帳；請先選擇尚未鎖帳的補登日期。`, 'error', 7000);
            return false;
          }

          const lines = this.buildLockedOrderCorrectionLines(before, normalizedDraft);
          if (!lines.length) {
            this.recordOperation('locked_order_correction_note', '鎖帳更正備註', detail, {
              orderId: before.id,
              fields: changed
            });
            this.clearOrderDraft(order.id);
            this.showToast('已記錄鎖帳更正備註；此修正不影響金流');
            return true;
          }

          const linePreview = lines
            .map(line => `・${line.customerName} ${line.paymentMethod}${line.topupChannel ? `(${line.topupChannel})` : ''}：${line.amount >= 0 ? '+' : ''}NT$ ${this.formatNumber(line.amount)}`)
            .join('\n');
          this.showConfirm(
            `${before.date} 已鎖帳，系統會在 ${correctionDate} 建立更正單，不修改原始明細。\n\n${linePreview}\n\n確定建立嗎？`,
            async () => {
              const now = new Date().toISOString();
              const correctionOrders = lines.map(line => ({
                id: this.generateStableId('corr'),
                date: correctionDate,
                customerId: line.customerId,
                customerName: line.customerName,
                gender: line.gender || '女',
                serviceName: line.serviceName,
                category: '更正',
                amount: line.amount,
                paymentMethod: line.paymentMethod,
                cashAmount: null,
                topupChannel: line.paymentMethod === '儲值進帳' ? (line.topupChannel || '現金') : null,
                source: 'correction_slip',
                correctionSlip: true,
                correctionForOrderId: before.id,
                correctionForDate: before.date,
                correctionReason: detail,
                syncStatus: 'active',
                createdAt: now,
                updatedAt: now
              }));
              this.orders.push(...correctionOrders);
              await this.saveOrders();
              this.recordOperation('locked_order_correction_slip', '建立鎖帳更正單', detail, {
                orderId: before.id,
                correctionOrderIds: correctionOrders.map(item => item.id),
                fields: changed,
                before: this.orderAuditFields().reduce((acc, field) => ({ ...acc, [field]: before?.[field] ?? null }), {}),
                after: this.orderAuditFields().reduce((acc, field) => ({ ...acc, [field]: normalizedDraft?.[field] ?? null }), {})
              });
              this.clearOrderDraft(order.id);
              this.showToast(`已建立 ${correctionOrders.length} 筆更正單`);
            },
            { title: '建立鎖帳更正單', subtitle: `${before.date} 原始帳目保持不變`, tone: 'warning', confirmLabel: '建立更正單', loadingLabel: '建立中…' }
          );
          return false;
        },
        isLockedOrderDeletionCorrection(id, reason) {
          return String(id || '').startsWith('corr_order_delete_') || String(reason || '').includes('刪除已鎖帳原單，改以更正單全額沖銷。');
        },
        hasLockedOrderDeletionCorrection(originalId) {
          return this.orders.some(row => row.correctionForOrderId === originalId && this.isOrderActive(row) &&
            this.isLockedOrderDeletionCorrection(row.id, row.correctionReason));
        },
        createLockedOrderDeleteCorrection(order) {
          if (!order?.id) return false;
          if (this.hasLockedOrderDeletionCorrection(order.id)) {
            this.showToast('這筆鎖帳原單已建立刪除沖銷，不會重複建立。', 'info');
            return false;
          }
          const owner = this.authUser?.id || null;
          const correctionDate = new Date().toLocaleDateString('sv-SE');
          if (this.isDateLocked(correctionDate)) {
            this.showToast(`${correctionDate} 已打烊鎖帳，無法在今日新增刪除沖銷更正單`, 'error', 7000);
            return false;
          }
          const before = JSON.parse(JSON.stringify(order));
          const negativeVector = Object.fromEntries(Object.entries(this.orderMoneyVector(before)).map(([key, value]) => [key, -value]));
          const lines = this.orderCorrectionLinesFromVector(negativeVector, before, '刪除沖銷');
          if (!lines.length) {
            this.showToast('此筆沒有可沖銷的金流金額', 'error');
            return false;
          }
          const detail = `${before.date || ''} ${before.customerName || ''} ${before.serviceName || ''}\n刪除已鎖帳原單，改以更正單全額沖銷。`;
          const linePreview = lines
            .map(line => `・${line.customerName} ${line.paymentMethod}${line.topupChannel ? `(${line.topupChannel})` : ''}：${line.amount >= 0 ? '+' : ''}NT$ ${this.formatNumber(line.amount)}`)
            .join('\n');
          this.showConfirm(
            `${before.date} 已鎖帳，不能刪除原始明細。\n\n系統會在 ${correctionDate} 建立刪除沖銷更正單：\n${linePreview}\n\n確定建立嗎？`,
            () => this.commitOrderDeletion(before, owner, current => {
              if (!this.isDateLocked(current.date) || this.isDateLocked(correctionDate)
                || correctionDate !== new Date().toLocaleDateString('sv-SE'))
                throw new Error('鎖帳狀態或沖銷日期已變更，請重新確認');
              if (this.hasLockedOrderDeletionCorrection(current.id)) throw new Error('這筆原單已有刪除沖銷，不會重複建立。');
              const now = new Date().toISOString();
              const correctionOrders = lines.map(line => ({
                id: 'corr_order_delete_' + encodeURIComponent(JSON.stringify([before.id, line.paymentMethod, line.topupChannel || null])),
                date: correctionDate,
                customerId: line.customerId,
                customerName: line.customerName,
                gender: line.gender || '女',
                serviceName: line.serviceName,
                category: '更正',
                amount: line.amount,
                paymentMethod: line.paymentMethod,
                cashAmount: null,
                topupChannel: line.paymentMethod === '儲值進帳' ? (line.topupChannel || '現金') : null,
                source: 'correction_slip',
                correctionSlip: true,
                correctionForOrderId: before.id,
                correctionForDate: before.date,
                correctionReason: detail,
                syncStatus: 'active',
                createdAt: now,
                updatedAt: now
              }));
              this.orders.push(...correctionOrders);
              const log = this.makeOperationLog('locked_order_delete_correction_slip', '建立鎖帳刪除沖銷更正單', detail, {
                orderId: before.id,
                correctionOrderIds: correctionOrders.map(item => item.id)
              });
              return { log, message: `已建立 ${correctionOrders.length} 筆刪除沖銷更正單` };
            }),
            { title: '建立刪除沖銷', subtitle: `${before.date} 原始帳目保持不變`, tone: 'danger', confirmLabel: '建立沖銷單', loadingLabel: '建立中…' }
          );
          return false;
        },
        async saveOrderDraft(order) {
          const draft = this.orderEditDraft(order);
          const normalizedDraft = this.normalizeOrderDraft(draft);
          const changed = this.orderAuditFields().filter(field =>
            JSON.stringify(order?.[field] ?? null) !== JSON.stringify(normalizedDraft?.[field] ?? null)
          );
          if (this.isDateLocked(order?.date) || this.isDateLocked(draft?.date)) {
            if (!this.validateOrderDraft(order, draft, { allowLocked: true })) return false;
            if (changed.length && changed.every(field => field === 'actualDurationMinutes')) {
              const before = JSON.parse(JSON.stringify(order));
              Object.assign(order, {
                actualDurationMinutes: normalizedDraft.actualDurationMinutes,
                actualDurationSource: normalizedDraft.actualDurationSource,
                updatedAt: new Date().toISOString()
              });
              await this.saveOrders();
              this.recordOperation('locked_order_time_update', '補登鎖帳實際工時', this.buildOrderCorrectionDetail(before, order, changed), {
                orderId: order.id,
                fields: changed
              });
              this.clearOrderDraft(order.id);
              this.showToast('實際工時已補登；金流與打烊數字未變更');
              return true;
            }
            return this.createLockedOrderCorrectionSlip(order, draft);
          }
          if (!this.validateOrderDraft(order, draft)) return false;
          this.selectOrderDraftCustomer(order);
          const before = JSON.parse(JSON.stringify(order));
          if (!changed.length) {
            this.clearOrderDraft(order.id);
            this.showToast('沒有需要儲存的修正', 'info');
            return true;
          }
          Object.assign(order, normalizedDraft, { updatedAt: new Date().toISOString() });
          await this.saveOrders();
          this.recordOperation('order_correction', '修正業績', this.buildOrderCorrectionDetail(before, order, changed), {
            orderId: order.id,
            fields: changed,
            before: this.orderAuditFields().reduce((acc, field) => ({ ...acc, [field]: before?.[field] ?? null }), {}),
            after: this.orderAuditFields().reduce((acc, field) => ({ ...acc, [field]: order?.[field] ?? null }), {})
          });
          this.clearOrderDraft(order.id);
          this.runIntegrityCheck(false);
          this.showToast(this.manualCloudMode && this.manualChangesPending ? '已存本機，待上傳' : '業績修正已儲存');
          return true;
        },
        cloneExpenseForDraft(expense = {}) {
          return {
            id: expense.id,
            date: expense.date || new Date().toLocaleDateString('sv-SE'),
            category: expense.category || this.expenseCategories[0] || '其他',
            amount: Number(expense.amount) || 0,
            paymentMethod: MomoCore.normalizeExpensePaymentMethod(expense.paymentMethod),
            notes: expense.notes || ''
          };
        },
        beginExpenseDraft(expense) {
          if (!expense?.id) return null;
          if (!this.expenseEditDrafts[expense.id]) {
            this.expenseEditDrafts = {
              ...this.expenseEditDrafts,
              [expense.id]: this.cloneExpenseForDraft(expense)
            };
          }
          return this.expenseEditDrafts[expense.id];
        },
        expenseEditDraft(expense) {
          return this.beginExpenseDraft(expense) || this.cloneExpenseForDraft(expense);
        },
        clearExpenseDraft(id) {
          if (!id || !this.expenseEditDrafts[id]) return;
          const next = { ...this.expenseEditDrafts };
          delete next[id];
          this.expenseEditDrafts = next;
        },
        cancelExpenseDraft(expense) {
          this.clearExpenseDraft(expense?.id);
          this.showToast('已取消本次支出修正', 'info');
        },
        expenseDraftHasChanges(expense) {
          const draft = this.expenseEditDraft(expense);
          return ['date', 'category', 'amount', 'paymentMethod', 'notes'].some(field =>
            JSON.stringify(expense?.[field] ?? null) !== JSON.stringify(draft?.[field] ?? null)
          );
        },
        saveExpenseDraft(expense) {
          const draft = this.expenseEditDraft(expense);
          if (!this.assertDateUnlocked(expense?.date) || !this.assertDateUnlocked(draft?.date)) return false;
          if(String(expense.id).startsWith('fixed:') && draft.date?.slice(0,7)!==expense.date.slice(0,7)){
            this.showToast('固定支出付款只能調整同月份日期','warning');return false;
          }
          if (!draft.category) {
            this.showToast('請選擇支出分類', 'error');
            return false;
          }
          if (!Number.isSafeInteger(Number(draft.amount)) || Number(draft.amount) <= 0) {
            this.showToast('支出金額請填正整數', 'error');
            return false;
          }
          const before = JSON.parse(JSON.stringify(expense));
          const normalized = {
            ...draft,
            amount: Number(draft.amount) || 0,
            paymentMethod: MomoCore.normalizeExpensePaymentMethod(draft.paymentMethod),
            notes: String(draft.notes || '').trim()
          };
          const changed = ['date', 'category', 'amount', 'paymentMethod', 'notes'].filter(field =>
            JSON.stringify(before?.[field] ?? null) !== JSON.stringify(normalized?.[field] ?? null)
          );
          if (!changed.length) {
            this.clearExpenseDraft(expense.id);
            this.showToast('沒有需要儲存的支出修正', 'info');
            return true;
          }
          Object.assign(expense, normalized, { updatedAt: new Date().toISOString() });
          this.saveExpenses();
          this.recordOperation('expense_update', '修改支出', `${expense.date} ${expense.category || ''} NT$ ${this.formatNumber(expense.amount || 0)} · ${changed.join('、')}`, { expenseId: expense.id });
          this.clearExpenseDraft(expense.id);
          this.runIntegrityCheck(false);
          this.showToast(this.manualCloudMode && this.manualChangesPending ? '已存本機，待上傳' : '支出修正已儲存');
          return true;
        },
        cloneInventoryForDraft(item = {}) {
          return {
            id: item.id,
            name: item.name || '',
            stock: Math.max(0, Number(item.stock) || 0),
            minStock: this.inventorySafetyStock(item),
            notes: item.notes || ''
          };
        },
        beginInventoryDraft(item) {
          if (!item?.id) return null;
          if (!this.inventoryEditDrafts[item.id]) {
            this.inventoryEditDrafts = {
              ...this.inventoryEditDrafts,
              [item.id]: this.cloneInventoryForDraft(item)
            };
          }
          return this.inventoryEditDrafts[item.id];
        },
        inventoryEditDraft(item) {
          return this.beginInventoryDraft(item) || this.cloneInventoryForDraft(item);
        },
        clearInventoryDraft(id) {
          if (!id || !this.inventoryEditDrafts[id]) return;
          const next = { ...this.inventoryEditDrafts };
          delete next[id];
          this.inventoryEditDrafts = next;
        },
        cancelInventoryDraft(item) {
          this.clearInventoryDraft(item?.id);
          this.showToast('已取消本次庫存修正', 'info');
        },
        inventoryDraftHasChanges(item) {
          const draft = this.inventoryEditDraft(item);
          const current = this.cloneInventoryForDraft(item);
          return ['name', 'stock', 'minStock', 'notes'].some(field =>
            JSON.stringify(current?.[field] ?? null) !== JSON.stringify(draft?.[field] ?? null)
          );
        },
        saveInventoryDraft(item) {
          const draft = this.inventoryEditDraft(item);
          const normalized = {
            ...draft,
            name: String(draft.name || '').trim(),
            stock: Math.max(0, Number(draft.stock) || 0),
            minStock: Math.max(1, Math.round(Number(draft.minStock) || 3)),
            notes: String(draft.notes || '').trim()
          };
          if (!normalized.name) {
            this.showToast('請輸入商品名稱', 'error');
            return false;
          }
          const before = this.cloneInventoryForDraft(item);
          const changed = ['name', 'stock', 'minStock', 'notes'].filter(field =>
            JSON.stringify(before?.[field] ?? null) !== JSON.stringify(normalized?.[field] ?? null)
          );
          if (!changed.length) {
            this.clearInventoryDraft(item.id);
            this.showToast('沒有需要儲存的庫存修正', 'info');
            return true;
          }
          Object.assign(item, normalized, { updatedAt: new Date().toISOString() });
          this.saveInventory();
          this.recordOperation('inventory_update', '修改庫存', `${item.name} · ${changed.join('、')}`, { itemId: item.id });
          this.clearInventoryDraft(item.id);
          this.showToast(this.manualCloudMode && this.manualChangesPending ? '已存本機，待上傳' : '庫存修正已儲存');
          return true;
        },
        buildCrmDraft(customer = {}) {
          const formula = this.crmFormulas[customer.id] || {};
          return {
            customerId: customer.id,
            name: customer.name || '',
            gender: customer.gender || '女',
            note: this.crmNotes[customer.id] || '',
            formula: {
              ...formula,
              tags: Array.isArray(formula.tags) ? [...formula.tags] : []
            }
          };
        },
        crmProfileDraft(cust) {
          const customer = this.customerMap[cust?.profileId || cust?.id] || cust;
          if (!customer?.id) return { customerId: '', name: '', gender: '女', note: '', formula: { tags: [] } };
          if (!this.crmEditDrafts[customer.id]) {
            this.crmEditDrafts = {
              ...this.crmEditDrafts,
              [customer.id]: this.buildCrmDraft(customer)
            };
          }
          return this.crmEditDrafts[customer.id];
        },
        crmDraftFormula(cust) {
          const draft = this.crmProfileDraft(cust);
          if (!draft.formula) draft.formula = { tags: [] };
          if (!Array.isArray(draft.formula.tags)) draft.formula.tags = [];
          return draft.formula;
        },
        crmDraftHasChanges(cust) {
          const customer = this.customerMap[cust?.profileId || cust?.id] || cust;
          if (!customer?.id) return false;
          const current = this.buildCrmDraft(customer);
          const draft = this.crmProfileDraft(customer);
          return JSON.stringify(current) !== JSON.stringify(draft);
        },
        toggleCustomerDraftTag(cust, tag) {
          const formula = this.crmDraftFormula(cust);
          const tags = Array.isArray(formula.tags) ? [...formula.tags] : [];
          const index = tags.indexOf(tag);
          if (index >= 0) tags.splice(index, 1);
          else tags.push(tag);
          formula.tags = tags;
        },
        cancelCrmDraft(cust) {
          const id = cust?.profileId || cust?.id;
          if (!id || !this.crmEditDrafts[id]) return;
          this.clearCrmDraft(id);
          this.showToast('已取消本次 CRM 修正', 'info');
        },
        clearCrmDraft(id) {
          if (!id || !this.crmEditDrafts[id]) return;
          const next = { ...this.crmEditDrafts };
          delete next[id];
          this.crmEditDrafts = next;
        },
        async saveCrmDraft(cust) {
          const customer = this.customerMap[cust?.profileId || cust?.id];
          if (!customer?.id) return false;
          const draft = this.crmProfileDraft(customer);
          const newName = String(draft.name || '').trim();
          if (!newName) {
            this.showToast('顧客姓名不可空白', 'error');
            return false;
          }
          const rollback = this.buildBackupData();
          const before = this.buildCrmDraft(customer);
          customer.name = newName;
          customer.gender = draft.gender || '女';
          customer.updatedAt = new Date().toISOString();
          this.orders.forEach(order => {
            if (order.customerId === customer.id) {
              order.customerName = customer.name;
              order.gender = customer.gender;
            }
          });
          this.prepaidLedger.forEach(entry => {
            if (entry.customerId === customer.id) entry.customerNameSnapshot = customer.name;
          });
          const formula = {
            ...(draft.formula || {}),
            tags: Array.isArray(draft.formula?.tags) ? [...draft.formula.tags] : [],
            updatedAt: new Date().toLocaleDateString('sv-SE')
          };
          this.crmNotes[customer.id] = String(draft.note || '').trim();
          this.crmFormulas[customer.id] = formula;
          try {
            await this.persistCurrentStateStrict(localStorage.getItem('momo_servicesConfigUpdatedAt'));
          } catch (error) {
            this.replaceBusinessStateFromBackup(rollback, true);
            throw new Error(`CRM 儲存失敗，原資料已回復：${error.message || error}`);
          }
          this.clearCrmDraft(customer.id);
          this.recordOperation('crm_profile_update', '儲存 CRM 修正', customer.name, {
            customerId: customer.id,
            changed: Object.keys(draft).filter(key => JSON.stringify(before?.[key]) !== JSON.stringify(draft?.[key]))
          });
          this.showToast(this.manualCloudMode && this.manualChangesPending ? '已存本機，待上傳' : 'CRM 修正已儲存');
          return true;
        },
        async guardedSaveOrder(order) {
          const snapshot = this.editSnapshots[`orders:${order?.id}`];
          const oldDate = snapshot?.date || order?.date;
          if (!this.assertDateUnlocked(oldDate) || !this.assertDateUnlocked(order?.date)) {
            this.restoreEditSnapshot('orders', order);
            return false;
          }
          const changed = snapshot
            ? this.orderAuditFields().filter(key => JSON.stringify(snapshot[key] ?? null) !== JSON.stringify(order[key] ?? null))
            : [];
          if (changed.length) order.updatedAt = new Date().toISOString();
          this.clearEditSnapshot('orders', order);
          await this.saveOrders();
          if (changed.length) {
            this.recordOperation('order_correction', '修正業績', this.buildOrderCorrectionDetail(snapshot, order, changed), {
              orderId: order.id,
              fields: changed,
              before: this.orderAuditFields().reduce((acc, field) => ({ ...acc, [field]: snapshot?.[field] ?? null }), {}),
              after: this.orderAuditFields().reduce((acc, field) => ({ ...acc, [field]: order?.[field] ?? null }), {})
            });
          }
          return true;
        },
        async guardedOrderCustomerChanged(order) {
          const snapshot = this.editSnapshots[`orders:${order?.id}`];
          const oldDate = snapshot?.date || order?.date;
          if (!this.assertDateUnlocked(oldDate) || !this.assertDateUnlocked(order?.date)) {
            this.restoreEditSnapshot('orders', order);
            return false;
          }
          await this.onOrderCustomerIdChanged(order);
          const changed = snapshot
            ? this.orderAuditFields().filter(key => JSON.stringify(snapshot[key] ?? null) !== JSON.stringify(order[key] ?? null))
            : [];
          if (changed.length) order.updatedAt = new Date().toISOString();
          if (changed.length) await this.saveOrders();
          this.clearEditSnapshot('orders', order);
          if (changed.length) {
            this.recordOperation('order_correction', '修正業績顧客', this.buildOrderCorrectionDetail(snapshot, order, changed), {
              orderId: order.id,
              fields: changed
            });
          }
          return true;
        },
        guardedSaveExpense(expense) {
          const snapshot = this.editSnapshots[`expenses:${expense?.id}`];
          const oldDate = snapshot?.date || expense?.date;
          if (!this.assertDateUnlocked(oldDate) || !this.assertDateUnlocked(expense?.date)) {
            this.restoreEditSnapshot('expenses', expense);
            return false;
          }
          const changed = snapshot ? Object.keys(snapshot).filter(key => JSON.stringify(snapshot[key]) !== JSON.stringify(expense[key])) : [];
          this.clearEditSnapshot('expenses', expense);
          this.saveExpenses();
          if (changed.length) this.recordOperation('expense_update', '修改支出', `${expense.date} ${expense.category || ''} NT$ ${this.formatNumber(expense.amount || 0)} · ${changed.join('、')}`, { expenseId: expense.id });
          return true;
        },
        unlockCloseoutDate(date = new Date().toLocaleDateString('sv-SE')) {
          if (!this.closeoutRecords?.[date]) return;
          this.showConfirm(`確定解除 ${date} 的鎖帳嗎？解除後可修改當日業績與支出，完成修正後請重新打烊。`, async () => {
            if (!this.assertCloudDeleteReady()) return;
            const record = MomoCore.cloneJsonValue(this.closeoutRecords[date]);
            if (this.manualCloudMode && this.cloudLastSync) {
              const owner = this.authUser?.id;
              const version = this.cloudBaseline.closeouts?.[date]?.version ?? record.version;
              if (!owner || !Number.isSafeInteger(version) || version < 1) throw new Error('無法核實這筆鎖帳紀錄，原帳保留。');
              const next = this.pendingCloseoutUnlocks.filter(row => row.owner !== owner || row.date !== date);
              next.push({ owner, date, version });
              const local = { ...this.closeoutRecords };
              delete local[date];
              if (this.deviceRecoveryBusy || this.manualUpload || this.syncing) throw new Error('正在儲存或同步，請稍後再試。');
              const marker = { ownerId:owner, reason:'local_change', at:new Date().toISOString() };
              this.deviceRecoveryBusy = true;
              let archive;
              try {
                archive = await this.prepareTemporaryWriteJournal('closeout_unlock', CLOSEOUT_UNLOCK_WRITE_KEYS, 'closeout_unlock', '解鎖前');
                if (this.authUser?.id !== owner || JSON.stringify(this.closeoutRecords[date]) !== JSON.stringify(record))
                  throw new Error('鎖帳或登入狀態已變更，未解除鎖帳。');
                this.commitDeviceReplacement([['momo_closeoutRecords', JSON.stringify(local)], ['momo_pending_closeout_unlocks', JSON.stringify(next)],
                  ['momo_cloud_pending_write',JSON.stringify(marker)]], archive);
                this.closeoutRecords = local;
                this.pendingCloseoutUnlocks = next;
                this.cloudPendingWrite = marker;
              } finally {
                if (archive) this.releaseTemporaryWriteJournal(archive.id);
                this.deviceRecoveryBusy = false;
              }
              return;
            }
            delete this.closeoutRecords[date];
            try {
              this.writeLocalStorageAtomically([['momo_closeoutRecords', JSON.stringify(this.closeoutRecords)]]);
              this.queueCloudSync();
              if (this.cloudReady && this.authUser) {
                const deleted = await this.deleteCloudRecord('closeouts', 'closeout_date', date);
                if (!deleted) throw new Error(this.cloudMessage || '雲端鎖帳紀錄未刪除');
              }
            } catch (error) {
              this.closeoutRecords[date] = record;
              this.writeLocalStorageAtomically([['momo_closeoutRecords', JSON.stringify(this.closeoutRecords)]]);
              this.queueCloudSync();
              throw new Error(`解除鎖帳失敗，原鎖帳已回復：${error.message || error}`);
            }
            this.recordOperation('closeout_unlock', '解除鎖帳', date);
            this.showToast(`已解除 ${date} 鎖帳`);
          }, { title: '解除每日鎖帳', subtitle: `${date} 將恢復可編輯狀態`, tone: 'warning', confirmLabel: '解除鎖帳', loadingLabel: '解除中…' });
        },
        pwaReloadGuardKey() {
          return 'momo_pwa_reload_guard';
        },
        pwaReloadDecision() {
          let lastReload = null;
          try {
            lastReload = safeParse(sessionStorage.getItem(this.pwaReloadGuardKey()), null);
          } catch (error) {
            return { allow: true, retryAfterMs: 0 };
          }
          return MomoCore.evaluatePwaReloadGuard(lastReload, Date.now(), 90000);
        },
        reloadAppOnce(reason = 'manual', delayMs = 0) {
          if (this._pwaReloadRequested) return false;
          const decision = this.pwaReloadDecision();
          if (!decision.allow) {
            const seconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
            this.pwaStatus = '已阻止重複載入';
            this.recordRuntimeDiagnostic('update', 'warning', '已阻止短時間內再次重新載入', { reason, retryAfterSeconds: seconds });
            this.showToast('已阻止重複重新整理，請關閉 App 後再開啟', 'warning', 7000);
            return false;
          }
          try {
            sessionStorage.setItem(this.pwaReloadGuardKey(), JSON.stringify({
              at: Date.now(),
              reason,
              version: this.appVersion
            }));
          } catch (error) {
            // Session storage may be unavailable in strict private browsing mode.
          }
          this._pwaReloadRequested = true;
          this.recordRuntimeDiagnostic('update', 'info', 'App 將重新載入一次以完成更新', { reason, version: this.appVersion });
          setTimeout(() => window.location.reload(), Math.max(0, Number(delayMs) || 0));
          return true;
        },
        async refreshPwaCacheStatus() {
          if (!('caches' in window)) {
            this.pwaCacheNames = [];
            return [];
          }
          try {
            const names = await caches.keys();
            this.pwaCacheNames = names;
            return names;
          } catch (error) {
            console.warn('PWA cache status failed:', error);
            this.pwaCacheNames = [];
            return [];
          }
        },
        async checkPwaUpdate(manual = false) {
          if (this.pwaCheckingUpdate) return false;
          this.pwaCheckingUpdate = true;
          this.pwaLastCheckedAt = new Date().toISOString();
          try {
            if (!('serviceWorker' in navigator)) {
              this.pwaStatus = '瀏覽器不支援';
              if (manual) this.showToast('此瀏覽器不支援 App 更新管理', 'error', 5000);
              return false;
            }

            const registration = this.pwaRegistration || await navigator.serviceWorker.getRegistration('/');
            if (!registration) {
              this.pwaStatus = '尚未啟用';
              if (manual) this.showToast('App 更新服務尚未啟用，請重新開啟一次', 'error', 5000);
              return false;
            }

            this.pwaRegistration = registration;
            const updatedRegistration = await registration.update();
            const waitingWorker = updatedRegistration.waiting || registration.waiting;
            if (waitingWorker) {
              this.pendingServiceWorker = waitingWorker;
              this.updateAvailable = true;
              this.pwaStatus = '有新版待套用';
              if (manual) this.showToast('偵測到新版本，可立即套用');
              return true;
            }

            if (updatedRegistration.installing || registration.installing) {
              this.pwaStatus = '新版安裝中';
              if (manual) this.showToast('新版正在安裝，稍後會提示更新');
              return true;
            }

            this.pwaStatus = navigator.serviceWorker.controller ? '已啟用' : '等待啟用';
            if (manual) this.showToast('目前已是最新版', 'info');
            return false;
          } catch (error) {
            console.warn('PWA update check failed:', error);
            this.pwaStatus = '檢查失敗';
            this.recordRuntimeDiagnostic('update', 'warning', 'App 更新檢查失敗', { error: String(error?.message || error) });
            if (manual) this.showToast(`檢查更新失敗：${error.message}`, 'error', 6000);
            return false;
          } finally {
            this.pwaCheckingUpdate = false;
            if (manual || !this.iosPerfMode) this.refreshPwaCacheStatus();
          }
        },
        schedulePwaAutoCheck(delay = 800, force = false) {
          if (!('serviceWorker' in navigator)) return;
          if (this.pwaAutoCheckTimer) clearTimeout(this.pwaAutoCheckTimer);
          this.pwaAutoCheckTimer = setTimeout(() => {
            const run = () => this.runPwaAutoCheck(force);
            if (this.iosPerfMode && 'requestIdleCallback' in window) {
              window.requestIdleCallback(run, { timeout: 2500 });
            } else {
              run();
            }
          }, delay);
        },
        async runPwaAutoCheck(force = false) {
          if (!('serviceWorker' in navigator)) return false;
          if (this.pwaCheckingUpdate || this.updateAvailable) return false;
          if (!force && this.pwaLastCheckedAt) {
            const elapsed = Date.now() - Date.parse(this.pwaLastCheckedAt);
            const minInterval = this.iosPerfMode ? 5 * 60 * 1000 : 2 * 60 * 1000;
            if (Number.isFinite(elapsed) && elapsed < minInterval) return false;
          }
          return this.checkPwaUpdate(false);
        },
        clearPwaCachesAndReload() {
          if (this.hasProtectedAppActivity) {
            this.recordRuntimeDiagnostic('update', 'warning', '清除快取已延後：目前有未完成的修改或同步');
            this.showToast('請先完成目前的修改或同步，再清除舊快取', 'warning', 6500);
            return;
          }
          if (!this.pwaReloadDecision().allow) {
            this.recordRuntimeDiagnostic('update', 'warning', '清除快取已阻止：短時間內曾重新載入');
            this.showToast('剛完成一次重新載入，請關閉 App 後再開啟', 'warning', 6500);
            return;
          }
          this.showConfirm('確定清除 App 舊快取並重新載入嗎？這不會刪除業績、CRM 或備份資料。', async () => {
            this.pwaClearingCache = true;
            try {
              if ('caches' in window) {
                const names = await caches.keys();
                await Promise.all(names.map(name => caches.delete(name)));
                this.pwaCacheNames = [];
              }
              this.recordOperation('pwa_cache_clear', '清除 App 快取', `版本 ${this.appVersion}`);
              this.showToast('已清除 App 快取，正在重新載入…');
              this.reloadAppOnce('cache_clear', 350);
            } catch (error) {
              console.warn('PWA cache clear failed:', error);
              this.showToast(`清除快取失敗：${error.message}`, 'error', 6000);
              this.pwaClearingCache = false;
            }
          }, { title: '清除 App 舊快取', subtitle: '營運資料與備份不會被刪除', tone: 'info', confirmLabel: '清除並重載', loadingLabel: '清理中…' });
        },
        setupPwaUpdateListener() {
          if (!('serviceWorker' in navigator)) {
            this.pwaStatus = '瀏覽器不支援';
            return;
          }
          window.addEventListener('load', async () => {
            try {
              let hadServiceWorkerController = Boolean(navigator.serviceWorker.controller);
              const registration = await navigator.serviceWorker.register('/service-worker.js');
              this.pwaRegistration = registration;
              this.pwaStatus = navigator.serviceWorker.controller ? '已啟用' : '等待啟用';
              this.refreshPwaCacheStatus();

              const showUpdatePrompt = (worker) => {
                if (!worker) return;
                this.pendingServiceWorker = worker;
                this.updateAvailable = true;
                this.pwaStatus = '有新版待套用';
              };

              if (registration.waiting && navigator.serviceWorker.controller) {
                showUpdatePrompt(registration.waiting);
              }
              this.schedulePwaAutoCheck(this.iosPerfMode ? 3200 : 1500, false);

              registration.addEventListener('updatefound', () => {
                const worker = registration.installing;
                if (!worker) return;
                this.pwaStatus = '新版安裝中';
                worker.addEventListener('statechange', () => {
                  if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                    showUpdatePrompt(worker);
                  } else if (worker.state === 'activated') {
                    this.pwaStatus = '已啟用';
                    this.refreshPwaCacheStatus();
                  }
                });
              });

              navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (this.pwaRefreshing) return;
                const replacedExistingController = hadServiceWorkerController;
                hadServiceWorkerController = true;
                this.pwaRefreshing = true;
                this.pendingServiceWorker = null;
                this.updateAvailable = false;
                this.pwaUpdateApplying = false;
                this.pwaStatus = '已啟用';

                if (!replacedExistingController) {
                  this.recordRuntimeDiagnostic('update', 'ok', 'App 更新服務已啟用', { version: this.appVersion });
                  setTimeout(() => { this.pwaRefreshing = false; }, 1000);
                  return;
                }

                if (this.iosPerfMode || this.hasProtectedAppActivity) {
                  this.pwaUpdateDeferred = this.hasProtectedAppActivity;
                  this.recordRuntimeDiagnostic('update', 'ok', this.hasProtectedAppActivity
                    ? '新版已啟用，因目前有未完成內容而未重新載入'
                    : '新版已啟用，重新開啟 App 後完成切換');
                  this.showToast('App 更新完成，關閉後重新開啟即可使用新版');
                  setTimeout(() => { this.pwaRefreshing = false; }, 1000);
                  return;
                }

                if (!this.reloadAppOnce('service_worker_update')) {
                  setTimeout(() => { this.pwaRefreshing = false; }, 1000);
                }
              });

              document.addEventListener('visibilitychange', () => {
                if (!document.hidden) this.schedulePwaAutoCheck(this.iosPerfMode ? 1600 : 300, false);
              });
              window.addEventListener('focus', () => this.schedulePwaAutoCheck(this.iosPerfMode ? 1800 : 500, false));
              window.addEventListener('pageshow', () => this.schedulePwaAutoCheck(this.iosPerfMode ? 2200 : 800, false));
              this.pwaAutoCheckInterval = setInterval(() => this.runPwaAutoCheck(false), 60 * 60 * 1000);
            } catch (error) {
              console.warn('PWA service worker registration failed:', error);
              this.pwaStatus = '註冊失敗';
              this.recordRuntimeDiagnostic('update', 'warning', 'App 更新服務啟用失敗', { error: String(error?.message || error) });
            }
          });
        },
        applyPwaUpdate() {
          if (this.pwaUpdateApplying) return;
          if (this.hasProtectedAppActivity) {
            this.pwaUpdateDeferred = true;
            this.recordRuntimeDiagnostic('update', 'warning', 'App 更新已延後：目前有未完成的修改或同步');
            this.showToast('請先完成目前的修改或同步，再套用 App 更新', 'warning', 6500);
            return;
          }
          if (!this.pwaReloadDecision().allow) {
            this.recordRuntimeDiagnostic('update', 'warning', 'App 更新已阻止：短時間內曾重新載入');
            this.showToast('剛完成一次更新，請關閉 App 後再開啟', 'warning', 6500);
            return;
          }
          if (!this.pendingServiceWorker) {
            this.checkPwaUpdate(true);
            return;
          }
          this.pwaUpdateDeferred = false;
          this.pwaUpdateApplying = true;
          this.recordRuntimeDiagnostic('update', 'info', '正在套用 App 新版本', { version: this.appVersion });
          this.showToast('正在更新到最新版…', 'loading', 6000);
          try {
            this.pendingServiceWorker.postMessage({ type: 'SKIP_WAITING' });
          } catch (error) {
            this.pwaUpdateApplying = false;
            this.recordRuntimeDiagnostic('update', 'error', 'App 更新套用失敗', { error: String(error?.message || error) });
            this.showToast('App 更新未完成，請稍後再試', 'error', 6500);
            return;
          }
          setTimeout(() => {
            if (!this.pwaRefreshing) this.pwaUpdateApplying = false;
          }, 10000);
        },
        dismissPwaUpdate() {
          this.updateAvailable = false;
          this.pwaUpdateDeferred = true;
        },
        generateStableId(prefix) {
          const randomPart = window.crypto && crypto.randomUUID
            ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
            : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
          return `${prefix}_${randomPart}`;
        },
        normalizeCustomerName(name) {
          return String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('zh-TW');
        },
        shortCustomerId(customerId) {
          return String(customerId || '').replace(/^cust_/, '').slice(-6).toUpperCase();
        },
        resolveMergedCustomerId(customerId) {
          let currentId = String(customerId || '');
          const visited = new Set();
          while (currentId && !visited.has(currentId)) {
            visited.add(currentId);
            const customer = this.rawCustomerMap?.[currentId]
              || this.customers.find(item => item.id === currentId);
            if (!customer?.mergedIntoCustomerId) break;
            currentId = String(customer.mergedIntoCustomerId);
          }
          return currentId || String(customerId || '');
        },
        customerDisplayGroup(customerId, name = '') {
          if (customerId) {
            const terminal = this.resolveMergedCustomerId(customerId);
            const group = this.customerTitleGroups.byCustomerId.get(terminal);
            if (group) return group;
          }
          const title = MomoCore.customerTitleKey(name);
          return title ? this.customerTitleGroups.byTitle.get(title) || null : null;
        },
        customerAccountLabel(customer) {
          const group = this.customerDisplayGroup(customer.id, customer.name);
          return group?.members.length > 1 ? `${group.name} · ${this.shortCustomerId(customer.id)}` : (group?.name || customer.name);
        },
        findCustomerByName(name) {
          return this.findCustomersByName(name)[0] || null;
        },
        findCustomersByName(name) {
          const group = this.customerDisplayGroup(null, name);
          return group ? group.members.map(id => this.rawCustomerMap[id]) : [];
        },
        findOrCreateCustomer(name, gender = '女', preferredId = null, forceNew = false) {
          const cleanName = String(name || '').trim().replace(/\s+/g, ' ');
          if (!cleanName) return null;
          if (preferredId && this.customerMap[preferredId]) return this.customerMap[preferredId];
          const matches = forceNew ? [] : this.findCustomersByName(cleanName);
          if (!forceNew && matches.length > 1) return null;
          const existing = matches[0] || null;
          if (existing) {
            if (!existing.gender && gender) existing.gender = gender;
            return existing;
          }
          const now = new Date().toISOString();
          const customer = {
            id: preferredId || this.generateStableId('cust'),
            name: cleanName,
            gender: gender || '女',
            createdAt: now,
            updatedAt: now
          };
          this.customers.push(customer);
          return customer;
        },
        selectNewOrderCustomer() {
          const customer = this.customerMap[this.newOrder.customerId];
          if (!customer) return;
          this.newOrder.customerName = customer.name;
          this.newOrder.gender = customer.gender || '女';
        },
        applyQuickService(service) {
          if (!service?.name) return;
          this.newOrder.serviceName = service.name;
          if(!this.manualPrice && Number(service.price)>0) this.newOrder.amount=Number(service.price);
        },
        async onOrderCustomerIdChanged(order) {
          const customer = this.customerMap[order.customerId];
          if (!customer) return;
          order.customerName = customer.name;
          order.gender = customer.gender || order.gender || '女';
          await this.saveOrders();
        },
        migrateCustomerIdentity() {
          const rawCustomers = Array.isArray(this.customers) ? this.customers : [];
          const ids = new Set();
          this.customers = rawCustomers
            .filter(customer => customer && customer.name)
            .map(customer => {
              let id = String(customer.id || '');
              if (!id || ids.has(id)) id = this.generateStableId('cust');
              ids.add(id);
              return {
                id,
                name: String(customer.name).trim(),
                gender: customer.gender || '女',
                mergedIntoCustomerId: customer.mergedIntoCustomerId || customer.merged_into_customer_id || null,
                archivedAt: customer.archivedAt || customer.archived_at || null,
                createdAt: customer.createdAt || new Date().toISOString(),
                updatedAt: customer.updatedAt || customer.createdAt || new Date().toISOString(),
                version: Number(customer.version) || 1
              };
            });

          const validCustomerIds = new Set(this.customers.map(customer => customer.id));
          this.customers.forEach(customer => {
            if (!validCustomerIds.has(customer.mergedIntoCustomerId) || customer.mergedIntoCustomerId === customer.id) {
              customer.mergedIntoCustomerId = null;
              customer.archivedAt = null;
            }
          });
          const customerById = new Map(this.customers.map(customer => [customer.id, customer]));
          this.customers.forEach(customer => {
            if (!customer.mergedIntoCustomerId) return;
            const path = [];
            const seen = new Set();
            let cursor = customer;
            while (cursor?.mergedIntoCustomerId) {
              if (seen.has(cursor.id)) {
                path.forEach(item => {
                  item.mergedIntoCustomerId = null;
                  item.archivedAt = null;
                });
                return;
              }
              seen.add(cursor.id);
              path.push(cursor);
              cursor = customerById.get(cursor.mergedIntoCustomerId);
            }
            if (cursor && cursor.id !== customer.id) {
              customer.archivedAt = customer.archivedAt || customer.updatedAt || new Date().toISOString();
            }
          });

          this.orders.forEach(order => {
            if (!order || !order.customerName || this.isBlockedSlot(order.customerName)) return;
            if (!order.customerId && MomoCore.isDirectPayment(order.paymentMethod)) return;
            let customer = order.customerId ? this.customers.find(item => item.id === order.customerId) : null;
            if (!customer) {
              const matches = this.findCustomersByName(order.customerName);
              customer = matches.length === 1 ? matches[0] : (matches.length ? null : this.findOrCreateCustomer(order.customerName, order.gender));
            }
            if (!customer) return;
            order.customerId = customer.id;
            if (!order.customerName) order.customerName = customer.name;
          });

          const migrateKeyedRecords = source => {
            const migrated = {};
            Object.entries(source && typeof source === 'object' ? source : {}).forEach(([key, value]) => {
              const existingCustomer = this.customers.find(customer => customer.id === key);
              const ambiguousLegacyName = !existingCustomer && this.findCustomersByName(key).length > 1;
              const customer = existingCustomer || this.findOrCreateCustomer(key, '女', null, ambiguousLegacyName);
              if (customer && migrated[customer.id] === undefined) migrated[customer.id] = value;
            });
            return migrated;
          };
          this.crmNotes = migrateKeyedRecords(this.crmNotes);
          this.crmFormulas = migrateKeyedRecords(this.crmFormulas);

          this.prepaidLedger = (Array.isArray(this.prepaidLedger) ? this.prepaidLedger : [])
            .filter(entry => entry && entry.customerId)
            .map(entry => {
              const signedAmount = Number(entry.signedAmount ?? (entry.type === 'in' ? entry.amount : -entry.amount)) || 0;
              return {
                ...entry,
                id: entry.id || this.generateStableId('txn'),
                signedAmount,
                amount: Math.abs(signedAmount),
                kind: entry.kind || (signedAmount >= 0 ? 'topup' : 'debit'),
                bucket: entry.bucket || (entry.kind === 'topup' ? 'topup' : entry.kind === 'debit' ? 'debit' : signedAmount >= 0 ? 'topup' : 'debit'),
                reversalOfEntryId: entry.reversalOfEntryId || entry.reversal_of_entry_id || null,
                transferGroupId: entry.transferGroupId || entry.transfer_group_id || null,
                systemManaged: Boolean(entry.systemManaged ?? entry.system_managed),
                createdAt: entry.createdAt || new Date().toISOString()
              };
            });
        },
        appendPrepaidLedgerEntry({ id, customerId, signedAmount, kind, bucket, date, sourceOrderId, serviceName, paymentMethod, note, reversalOfEntryId, transferGroupId, systemManaged }) {
          const amount = Math.round(Number(signedAmount) || 0);
          if (!customerId || !amount) return null;
          const customer = this.customerMap[customerId];
          const entry = {
            id: id || this.generateStableId('txn'),
            customerId,
            customerNameSnapshot: customer ? customer.name : '未知顧客',
            signedAmount: amount,
            amount: Math.abs(amount),
            kind: kind || (amount > 0 ? 'topup' : 'debit'),
            bucket: bucket || (amount > 0 ? 'topup' : 'debit'),
            date: date || new Date().toLocaleDateString('sv-SE'),
            sourceOrderId: sourceOrderId || null,
            serviceName: serviceName || (amount > 0 ? '儲值進帳' : '儲值扣款'),
            paymentMethod: paymentMethod || (amount > 0 ? '儲值進帳' : '儲值扣款'),
            note: note || '',
            reversalOfEntryId: reversalOfEntryId || null,
            transferGroupId: transferGroupId || null,
            systemManaged: Boolean(systemManaged),
            createdAt: new Date().toISOString()
          };
          this.prepaidLedger.push(entry);
          return entry;
        },
        getOrderPrepaidBucket(order = {}) {
          return MomoCore.getOrderPrepaidBucket(order);
        },
        prepaidKindForTarget(target, bucket, fallback = 'adjustment') {
          return MomoCore.prepaidKindForTarget(target, bucket, fallback);
        },
        getOrderPrepaidTarget(order) {
          return MomoCore.getOrderPrepaidTarget(order);
        },
        prepaidEntryReversed(entry = {}) {
          return MomoCore.prepaidEntryReversed(this.prepaidLedger, entry);
        },
        canReversePrepaidEntry(entry = {}) {
          return MomoCore.canReversePrepaidEntry(this.prepaidLedger, entry);
        },
        reversePrepaidLedgerEntry(entry = {}) {
          if (!this.canReversePrepaidEntry(entry)) {
            this.showToast(entry.sourceOrderId ? '訂單分錄請直接更正訂單，系統會自動追加差額' : '此儲值分錄已沖銷或不可沖銷', 'error');
            return;
          }
          const today = new Date().toLocaleDateString('sv-SE');
          if (this.isDateLocked(today)) {
            this.showToast(`${today} 已打烊鎖帳，無法在今日新增沖銷分錄`, 'error', 7000);
            return;
          }
          const amount = Math.round(Number(entry.signedAmount) || 0);
          this.showConfirm(
            `確定沖銷這筆儲值帳本嗎？\n\n${entry.date} ${entry.customerName || entry.customerNameSnapshot || ''}\n${this.ledgerKindLabel(entry.kind)}：${amount >= 0 ? '+' : ''}NT$ ${this.formatNumber(amount)}\n\n系統會新增一筆反向分錄，不會刪除原紀錄。`,
            async () => {
              const payload = MomoCore.buildPrepaidReversalPayload(entry, today);
              if (!payload || !this.canReversePrepaidEntry(entry)) {
                this.showToast('此分錄已無法沖銷，請重新整理後再確認', 'error');
                return;
              }
              const reversal = this.appendPrepaidLedgerEntry(payload);
              await this.saveCustomerData();
              this.recordOperation('prepaid_ledger_reversal', '儲值帳本反向沖銷', `${entry.customerName || entry.customerNameSnapshot || ''} ${this.ledgerKindLabel(entry.kind)} NT$ ${this.formatNumber(amount)}`, {
                ledgerEntryId: entry.id,
                reversalEntryId: reversal?.id || null,
                customerId: entry.customerId
              });
              this.showToast('已新增反向沖銷分錄');
            },
            { title: '儲值帳本反向沖銷', subtitle: '原始分錄會保留供日後對帳', tone: 'warning', confirmLabel: '建立反向分錄', loadingLabel: '建立中…' }
          );
        },
        reconcilePrepaidLedger(deletionIds = null, changedOrderIds = null) {
          const today = new Date().toLocaleDateString('sv-SE');
          this.orders.forEach(order => {
            if (changedOrderIds && !changedOrderIds.has(order?.id)) return;
            if (!order || !order.id || !order.customerName || this.isBlockedSlot(order.customerName)) return;
            if (!order.customerId && MomoCore.isDirectPayment(order.paymentMethod)) return;
            let customer = order.customerId ? this.rawCustomerMap[order.customerId] : null;
            if (!customer) {
              const matches = this.findCustomersByName(order.customerName);
              customer = matches.length === 1 ? matches[0] : (matches.length ? null : this.findOrCreateCustomer(order.customerName, order.gender));
            }
            if (!customer) return;
            order.customerId = customer.id;
            if (!order.customerName) order.customerName = customer.name;
          });
          const accountingOrderIds = new Set(this.accountingOrders.map(order => String(order.id || '')));
          const planned = MomoCore.planPrepaidLedgerReconciliation(this.orders, this.prepaidLedger, {
            today,
            accountingOrderIds,
            resolveCustomerId: customerId => this.resolveMergedCustomerId(customerId)
          });
          const ledgerIds = deletionIds ? new Set(this.prepaidLedger.map(entry => entry.id)) : null;
          planned.forEach(payload => {
            if (changedOrderIds && !changedOrderIds.has(payload.sourceOrderId)) return;
            if (deletionIds?.has(payload.sourceOrderId)) {
              // Two devices computing the same deletion adjustment use the same insert-only key.
              payload.id = 'txn_order_delete_' + encodeURIComponent(JSON.stringify([payload.sourceOrderId, payload.customerId,
                payload.date, payload.bucket, payload.kind, payload.signedAmount]));
              if (ledgerIds.has(payload.id)) throw new Error('這筆業績的沖銷已有紀錄，請先核對儲值帳本。');
              ledgerIds.add(payload.id);
            }
            this.appendPrepaidLedgerEntry(payload);
          });
        },
        async saveCustomerData() {
          const previousCustomers = safeParse(localStorage.getItem('momo_customers'), []);
          const previousLedger = safeParse(localStorage.getItem('momo_prepaidLedger'), []);
          try {
            await this.writeProtectedStorageEntries([
              ['momo_customers', JSON.stringify(this.customers)],
              ['momo_prepaidLedger', JSON.stringify(this.prepaidLedger)],
              ['momo_data_schema_version', String(this.dataSchemaVersion)]
            ]);
            this.queueCloudSync();
            return true;
          } catch (error) {
            this.customers = Array.isArray(previousCustomers) ? previousCustomers : [];
            this.prepaidLedger = Array.isArray(previousLedger) ? previousLedger : [];
            this.showToast('顧客與儲值帳本儲存失敗，畫面已回復上次完整版本', 'error', 9000);
            throw error;
          }
        },
        // LocalStorage loading
        async loadFromLocalStorage({ readOnly = false } = {}) {
          const recovery = this.recoverInterruptedStorageWrite();
          const clone = value => JSON.parse(JSON.stringify(value));
          const storedSchemaVersion = Math.max(1, Number(localStorage.getItem('momo_data_schema_version')) || 1);
          const parsedOrders = safeParse(localStorage.getItem('momo_orders'), clone(defaultOrders));
          const parsedExpenses = safeParse(localStorage.getItem('momo_expenses'), clone(defaultExpenses));
          const parsedInventory = safeParse(localStorage.getItem('momo_inventory'), clone(defaultInventory));
          this.orders = Array.isArray(parsedOrders) ? parsedOrders : clone(defaultOrders);
          this.expenses = (Array.isArray(parsedExpenses) ? parsedExpenses : clone(defaultExpenses)).map(expense => ({
            ...expense,
            paymentMethod: MomoCore.normalizeExpensePaymentMethod(expense?.paymentMethod)
          }));
          this.inventory = Array.isArray(parsedInventory) ? parsedInventory : clone(defaultInventory);
          this.customers = safeParse(localStorage.getItem('momo_customers'), []);
          this.prepaidLedger = safeParse(localStorage.getItem('momo_prepaidLedger'), []);
          this.crmNotes = safeParse(localStorage.getItem('momo_crmNotes'), clone(defaultCrmNotes));
          this.crmFormulas = safeParse(localStorage.getItem('momo_crmFormulas'), {});
          const parsedCloseouts = safeParse(localStorage.getItem('momo_closeoutRecords'), {});
          this.closeoutRecords = Object.fromEntries(Object.entries(parsedCloseouts || {}).map(([date, record]) => {
            const cash = Math.round(Number(record?.cash) || 0);
            const cashPrepaidIn = Math.round(Number(record?.cashPrepaidIn) || 0);
            return [date, {
              ...record,
              openingCash: Math.max(0, Math.round(Number(record?.openingCash) || 0)),
              cashExpenses: Math.max(0, Math.round(Number(record?.cashExpenses) || 0)),
              actualCashIn: record?.actualCashIn === undefined || record?.actualCashIn === null
                ? cash + cashPrepaidIn
                : Math.round(Number(record.actualCashIn) || 0)
            }];
          }));
          const savedServicesConfig = safeParse(localStorage.getItem('momo_servicesConfig'), clone(defaultServicesConfig));
          this.servicesConfig = Array.isArray(savedServicesConfig) ? savedServicesConfig : clone(defaultServicesConfig);
          const todayRecord = this.closeoutRecords[new Date().toLocaleDateString('sv-SE')];
          if (todayRecord) {
            this.closeoutOpeningCash = Math.max(0, Number(todayRecord.openingCash) || 0);
            this.closeoutCashCount = todayRecord.countedCash;
            this.closeoutNote = todayRecord.note || '';
          }
          // This startup already restored a verified, current order snapshot.
          // Do not reserialize it through the legacy, space-hungry journal again.
          if (readOnly || recovery.blocked || ['manual_order_write_interrupted', 'order_delete_interrupted', 'business_write_interrupted'].includes(this.storageRecoveryNotice?.reason)) return;
          this.migrateLegacyCalendarActualDurations(storedSchemaVersion);

          // 一次性移除舊版內建範例；只比對固定範例 ID／原始內容，不碰正式資料
          if (localStorage.getItem('momo_examples_removed_v1') !== '1') {
            const demoExpenseIds = new Set(['exp_1', 'exp_2', 'exp_3']);
            const demoInventoryIds = new Set(['inv_1', 'inv_2', 'inv_3', 'inv_4']);
            const demoCrmNotes = {
              '怡君': '敏感性頭皮，洗髮時力道要輕，水溫偏好溫涼。\n配方：染髮使用 7-CB 巧克力棕，搭配 6% 雙氧。',
              '冠宇': '鬢角剪短，偏好日系抓整風格。\n配方：挑染使用漂粉1次，上色 8-MT 薄荷灰。',
              '美玲': '喜歡喝熱水。注重髮質保養。\n配方：每兩週做一次結構式護髮，居家搭配護髮素。'
            };

            this.orders = this.orders.filter(order => !String(order.id || '').startsWith('mock_'));
            this.expenses = this.expenses.filter(expense => !demoExpenseIds.has(String(expense.id || '')));
            this.inventory = this.inventory.filter(item => !demoInventoryIds.has(String(item.id || '')));
            Object.entries(demoCrmNotes).forEach(([name, note]) => {
              if (this.crmNotes[name] === note) delete this.crmNotes[name];
            });

            localStorage.setItem('momo_examples_removed_v1', '1');
          }

          this.migrateCustomerIdentity();
          this.reconcilePrepaidLedger();

          await this.saveToLocalStorage({ queueCloud: storedSchemaVersion < this.dataSchemaVersion });
        },

        recoverInterruptedStorageWrite() {
          if (this.storageRecoveryBlocked) return { recovered: false, blocked: true };
          const raw = localStorage.getItem('momo_restore_in_progress');
          if (!raw) return { recovered: false, blocked: false };
          const journal = safeParse(raw, null);
          if (!journal || journal.version !== 1 || !Array.isArray(journal.previous)
            || journal.previous.some(item => !Array.isArray(item) || item.length !== 2 || typeof item[0] !== 'string')) {
            this.storageRecoveryBlocked = {
              detectedAt: new Date().toISOString(),
              reason: 'invalid_restore_journal'
            };
            return { recovered: false, blocked: true };
          }
          try {
            [...journal.previous].reverse().forEach(([key, value]) => {
              if (value === null) localStorage.removeItem(key);
              else localStorage.setItem(key, String(value));
            });
            localStorage.removeItem('momo_restore_in_progress');
            const notice = {
              recoveredAt: new Date().toISOString(),
              interruptedAt: journal.startedAt || null
            };
            localStorage.setItem('momo_storage_recovery_notice', JSON.stringify(notice));
            this.storageRecoveryNotice = notice;
            this.storageRecoveryBlocked = null;
            return { recovered: true, blocked: false };
          } catch (error) {
            this.storageRecoveryBlocked = {
              detectedAt: new Date().toISOString(),
              reason: 'restore_journal_recovery_failed',
              message: String(error?.message || error)
            };
            return { recovered: false, blocked: true };
          }
        },

        // LocalStorage saving (legacy fallback for compatibility)
        saveToLocalStorage(options = {}) {
          return this.persistCurrentStateStrict(
            localStorage.getItem('momo_servicesConfigUpdatedAt'),
            { queueCloud: options.queueCloud === true }
          );
        },
        buildBusinessStorageEntries(servicesUpdatedAt = localStorage.getItem('momo_servicesConfigUpdatedAt')) {
          return [
            ['momo_orders', JSON.stringify(this.orders)],
            ['momo_expenses', JSON.stringify(this.expenses)],
            ['momo_inventory', JSON.stringify(this.inventory)],
            ['momo_customers', JSON.stringify(this.customers)],
            ['momo_prepaidLedger', JSON.stringify(this.prepaidLedger)],
            ['momo_crmNotes', JSON.stringify(this.crmNotes)],
            ['momo_crmFormulas', JSON.stringify(this.crmFormulas)],
            ['momo_closeoutRecords', JSON.stringify(this.closeoutRecords)],
            ['momo_servicesConfig', JSON.stringify(this.servicesConfig)],
            ['momo_operation_logs', JSON.stringify(this.operationLogs)],
            ['momo_data_schema_version', String(this.dataSchemaVersion)],
            ['momo_servicesConfigUpdatedAt', servicesUpdatedAt || null]
          ];
        },
        changedLocalStorageEntries(entries) {
          return entries.map(([key, value]) => [String(key), value === null ? null : String(value)])
            .filter(([key, value]) => localStorage.getItem(key) !== value);
        },
        writeLocalStorageAtomically(entries = []) {
          if (this.storageRecoveryBlocked || localStorage.getItem('momo_restore_in_progress')) {
            throw new Error('資料回復尚未完成，已阻止新的本機寫入');
          }
          const normalized = this.changedLocalStorageEntries(entries);
          if (!normalized.length) return;
          if (this.deviceRecoveryBusy) throw new Error('裝置正在儲存另一項資料，這次尚未寫入');
          if (normalized.length !== 1) throw new Error('多項資料須使用獨立回復保護，這次尚未寫入');
          const [[key, value]] = normalized;
          try {
            // Web Storage applies a single setItem/removeItem without a partial value.
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
          } catch (error) {
            throw new Error(`本機儲存空間不足或無法寫入，原資料已保留：${error.message || error}`);
          }
        },
        async writeProtectedStorageEntries(entries) {
          const changed = this.changedLocalStorageEntries(entries);
          if (changed.length <= 1) return this.writeLocalStorageAtomically(changed);
          return this.withTemporaryBusinessWrite(archive => this.commitDeviceReplacement(entries, archive));
        },
        async withTemporaryBusinessWrite(work) {
          if (this.deviceRecoveryBusy || this.formActionBusy.order || this.syncing)
            throw new Error('裝置正在同步或儲存，這次尚未寫入');
          const owner = this.authUser?.id || null;
          const cloudWriteInFlight = this.cloudSyncInFlight;
          this.deviceRecoveryBusy = true;
          let archive;
          try {
            archive = await this.prepareTemporaryWriteJournal('business_write', this.deviceRecoveryKeys(owner), 'business_write', '儲存前');
            if ((this.authUser?.id || null) !== owner || this.cloudSyncInFlight !== cloudWriteInFlight || this.formActionBusy.order || this.syncing)
              throw new Error('登入或同步狀態剛有變動，這次尚未寫入');
            return work(archive);
          } finally {
            if (archive) this.releaseTemporaryWriteJournal(archive.id);
            this.deviceRecoveryBusy = false;
          }
        },
        deviceRecoveryKeys(owner) {
          return [...PRIMARY_LOCAL_KEYS, 'momo_data_schema_version', 'momo_servicesConfigUpdatedAt',
            'momo_cloud_restore_pending', 'momo_cloud_pending_write', 'momo_cloud_last_sync',
            ...(owner ? [`momo_cloud_migrated_${owner}`] : [])];
        },
        async deviceRecoveryStore(mode, operation) {
          return this.withDeviceStores('momohair-device-recovery', ['archives'], mode,
            tx => operation(tx.objectStore('archives')));
        },
        async withDeviceStores(databaseName, storeNames, mode, operation, { openMs = 8000, transactionMs = 10000 } = {}) {
          const db = await new Promise((resolve, reject) => {
            if (!window.indexedDB) return reject(new Error('此瀏覽器不允許保存獨立保護副本'));
            const request = window.indexedDB.open(databaseName, 1);
            let expired = false;
            const timeout = setTimeout(() => { expired = true; reject(new Error('開啟保護空間逾時')); }, openMs);
            request.onupgradeneeded = () => {
              for (const name of storeNames) request.result.createObjectStore(name, { keyPath: 'id' });
            };
            request.onerror = () => { clearTimeout(timeout); reject(request.error); };
            request.onsuccess = () => {
              clearTimeout(timeout);
              if (expired) request.result.close();
              else resolve(request.result);
            };
          });
          try {
            return await new Promise((resolve, reject) => {
              const tx = db.transaction(storeNames, mode);
              let requestError = null;
              const timer = setTimeout(() => {
                reject(new Error('保護副本儲存逾時'));
                try { tx.abort(); } catch (_) {}
              }, transactionMs);
              tx.onerror = event => { requestError = event.target.error; };
              tx.onabort = () => { clearTimeout(timer); reject(tx.error || requestError || new Error('無法存取保護副本')); };
              try {
                const request = operation(tx);
                tx.oncomplete = () => {
                  clearTimeout(timer);
                  resolve(Array.isArray(request) ? request.map(item => item.result) : request.result);
                };
              } catch (error) {
                clearTimeout(timer);
                try { tx.abort(); } catch (_) {}
                reject(error);
              }
            });
          } finally {
            db.close();
          }
        },
        async archiveDeviceBeforeReplacement(reason) {
          if (this.storageRecoveryBlocked || localStorage.getItem('momo_restore_in_progress')) {
            throw new Error('有未完成的本機回復，已停止新的還原或覆蓋');
          }
          const owner = this.authUser?.id || null;
          const time = new Date().toISOString();
          const previous = this.deviceRecoveryKeys(owner).map(key => [key, localStorage.getItem(key)]);
          const archived = { id: `${time}|${owner || 'local'}|${this.generateStableId('safe')}`, owner, reason, time,
            previous, payload: this.buildBackupData() };
          await this.deviceRecoveryStore('readwrite', store => store.add(archived));
          const verified = await this.deviceRecoveryStore('readonly', store => store.get(archived.id));
          if (!verified || JSON.stringify(verified.previous) !== JSON.stringify(previous))
            throw new Error('保護副本存入後無法完整讀回');
          return { id: archived.id, owner, time, previous };
        },
        prepareCalendarWriteJournal() {
          return this.prepareTemporaryWriteJournal('calendar_sync', CALENDAR_WRITE_KEYS, 'calendar', '同步前');
        },
        prepareManualOrderWriteJournal() {
          return this.prepareTemporaryWriteJournal('manual_order_entry', ORDER_WRITE_KEYS, 'manual_order', '新增業績前');
        },
        prepareOrderDeletionWriteJournal() {
          return this.prepareTemporaryWriteJournal('order_delete', ORDER_WRITE_KEYS, 'order_delete', '刪除業績前');
        },
        async prepareTemporaryWriteJournal(reason, keys, idPrefix, title) {
          if (this.storageRecoveryBlocked || localStorage.getItem('momo_restore_in_progress'))
            throw new Error('有尚未完成的本機資料回復，請關掉再重開 App，不要清除瀏覽器資料。');
          const owner = this.authUser?.id || null;
          const time = new Date().toISOString();
          const archive = {
            id: `${time}|${owner || 'local'}|${this.generateStableId(idPrefix)}`,
            owner, time, reason,
            previous: keys.map(key => [key, localStorage.getItem(key)])
          };
          try {
            await this.deviceRecoveryStore('readwrite', store => store.add(archive));
            const verified = await this.deviceRecoveryStore('readonly', store => store.get(archive.id));
            if (verified?.reason !== archive.reason || verified.previous?.length !== archive.previous.length ||
                archive.previous.some(([key, value], index) => verified.previous[index]?.[0] !== key || verified.previous[index]?.[1] !== value))
              throw new Error('無法完整讀回保護副本');
            return archive;
          } catch (error) {
            this.releaseTemporaryWriteJournal(archive.id);
            throw new Error(`無法保存${title}的回復副本；這次沒有更動本機帳目（${error?.message || '瀏覽器儲存不可用'}）。`);
          }
        },
        releaseTemporaryWriteJournal(id) {
          // Delete only this write's temporary copy, never a user's backup.
          try {
            if (safeParse(localStorage.getItem('momo_restore_in_progress'), null)?.id === id) return;
            this.deviceRecoveryStore('readwrite', store => store.delete(id)).catch(() => {});
          } catch (_) {}
        },
        async withDeviceRecovery(reason, validate, commit) {
          if (this.deviceRecoveryBusy) throw new Error('這台裝置已在處理另一個還原');
          this.deviceRecoveryBusy = true;
          this.deviceRecoveryError = '';
          let stage = '檢查要載入的資料';
          try {
            validate();
            stage = '保存這台裝置的舊資料';
            const archive = await this.archiveDeviceBeforeReplacement(reason);
            stage = '寫入這台裝置';
            if ((this.authUser?.id || null) !== archive.owner) throw new Error('登入帳號已變更，請重新預覽');
            return commit(archive);
          } catch (error) {
            this.deviceRecoveryError = `${stage}：${error?.message || '操作未完成'}`;
            throw new Error(this.deviceRecoveryError);
          } finally {
            this.deviceRecoveryBusy = false;
          }
        },
        writeDeviceStorageEntries(entries) {
          // Free space from smaller replacement values before writing growing keys.
          const growth = ([key, value]) => (value?.length || 0) - (localStorage.getItem(key)?.length || 0);
          [...entries].sort((a, b) => growth(a) - growth(b)).forEach(([key, value]) => {
            if (localStorage.getItem(key) === value) return;
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
          });
        },
        commitDeviceReplacement(entries, archive) {
          if (this.storageRecoveryBlocked || localStorage.getItem('momo_restore_in_progress'))
            throw new Error('有未完成的本機回復，已停止覆蓋');
          const previous = new Map(archive.previous);
          if (entries.some(([key]) => !previous.has(key)) ||
              archive.previous.some(([key, value]) => localStorage.getItem(key) !== value))
            throw new Error('這台裝置的資料剛有變動，保護副本仍保留，請重新預覽');
          // The full rollback is already in IndexedDB, not a second copy in LocalStorage.
          try {
            localStorage.setItem('momo_restore_in_progress', JSON.stringify({ version: 2, id: archive.id, startedAt: archive.time }));
          } catch (_) {
            throw new Error('這台裝置無法寫入回復標記，原資料和保護副本均保留，雲端未變更');
          }
          try {
            this.writeDeviceStorageEntries(entries);
            localStorage.removeItem('momo_restore_in_progress');
          } catch (error) {
            try {
              this.writeDeviceStorageEntries(archive.previous);
              localStorage.removeItem('momo_restore_in_progress');
            } catch (_) {
              this.storageRecoveryBlocked = { detectedAt: new Date().toISOString(), reason: 'device_commit_rollback', archiveId: archive.id };
              throw new Error('本機寫入中斷，保護副本仍在。請關掉再重開，系統會嘗試回復；不要清除資料');
            }
            throw new Error('這台裝置剩餘儲存空間不足或無法寫入，原資料已回復，雲端未變更');
          }
        },
        async recoverInterruptedDeviceCommit(journal) {
          try {
            const archive = await this.deviceRecoveryStore('readonly', store => store.get(journal.id));
            const orderJournal = ['manual_order_entry', 'order_delete'].includes(archive?.reason);
            const temporaryKeys = archive?.reason === 'closeout_unlock' ? CLOSEOUT_UNLOCK_WRITE_KEYS
              : archive?.reason === 'calendar_sync' ? CALENDAR_WRITE_KEYS
              : orderJournal ? ORDER_WRITE_KEYS : archive?.reason === 'expense_delete' ? EXPENSE_DELETE_WRITE_KEYS
                : archive?.reason === 'inventory_delete' ? INVENTORY_DELETE_WRITE_KEYS : null;
            const allowed = new Set(temporaryKeys || this.deviceRecoveryKeys(archive?.owner));
            if (!archive || !Array.isArray(archive.previous) || archive.previous.length !== allowed.size
               || archive.previous.some(row => !Array.isArray(row) || row.length !== 2)
              || new Set(archive.previous.map(row => row[0])).size !== allowed.size
              || archive.previous.some(([key, value]) => !allowed.has(key) || (value !== null && typeof value !== 'string'))) {
              throw new Error('找不到完整的保護副本');
            }
            if (safeParse(localStorage.getItem('momo_restore_in_progress'), null)?.id !== journal.id) return;
            this.writeDeviceStorageEntries(archive.previous);
            localStorage.removeItem('momo_restore_in_progress');
            this.cloudLastSync = localStorage.getItem('momo_cloud_last_sync');
            this.cloudPendingWrite = safeParse(localStorage.getItem('momo_cloud_pending_write'), null);
            if (archive.reason === 'closeout_unlock') this.pendingCloseoutUnlocks = safeParse(localStorage.getItem('momo_pending_closeout_unlocks'), []) || [];
            this.cloudRestorePending = safeParse(localStorage.getItem('momo_cloud_restore_pending'), null);
            if (['expense_delete', 'inventory_delete'].includes(archive.reason)) this.rowDeletionQueue = this.readRowDeletionQueue();
            const businessJournal = archive.reason === 'business_write';
            if (orderJournal || businessJournal) this.operationLogs = safeParse(localStorage.getItem('momo_operation_logs'), []);
            this.storageRecoveryNotice = { recoveredAt: new Date().toISOString(),
              reason: archive.reason === 'order_delete' ? 'order_delete_interrupted'
                : orderJournal ? 'manual_order_write_interrupted' : businessJournal ? 'business_write_interrupted' : 'device_write_interrupted' };
            if (temporaryKeys || businessJournal) this.releaseTemporaryWriteJournal(archive.id);
          } catch (_) {
            this.storageRecoveryBlocked = { detectedAt: new Date().toISOString(), reason: 'device_commit_rollback', archiveId: journal.id };
          }
        },
        async downloadLastDeviceRecovery() {
          try {
            const owner = this.authUser?.id || null;
            const interrupted = this.storageRecoveryBlocked?.archiveId;
            const keys = interrupted ? [] : await this.deviceRecoveryStore('readonly', store => store.getAllKeys());
            const key = interrupted || keys.filter(key => {
              const [, account, id] = String(key).split('|');
              return account === (owner || 'local') && !/^(calendar|manual_order|order_delete|expense_delete|inventory_delete|business_write)_/.test(id || '');
            }).sort().pop();
            if (!key) return this.showToast('本機還沒有覆蓋／還原前的保護副本', 'info');
            const archive = await this.deviceRecoveryStore('readonly', store => store.get(key));
            if (!archive || (!interrupted && archive.owner !== owner) || (this.authUser?.id || null) !== owner) return;
            const backup = ['calendar_sync', 'manual_order_entry', 'order_delete', 'expense_delete', 'inventory_delete', 'business_write'].includes(archive.reason)
              ? this.temporaryJournalRecoveryBackup(archive) : archive.payload;
            this.downloadBackupFile(backup, `MOMO_裝置保護副本_${archive.time.replace(/[:.]/g, '-')}.json`);
          } catch (_) {
            this.showToast('讀不到裝置的保護副本，請保留瀏覽器資料', 'error');
          }
        },
        temporaryJournalRecoveryBackup(archive) {
          const backup = this.buildBackupData();
          const previous = new Map(archive.previous);
          if (['expense_delete', 'inventory_delete'].includes(archive.reason)) {
            const key = archive.reason === 'expense_delete' ? 'momo_expenses' : 'momo_inventory';
            backup[key] = previous.get(key) === null ? [] : JSON.parse(previous.get(key));
            return backup;
          }
          for (const key of ['momo_orders', 'momo_customers', 'momo_prepaidLedger']) {
            backup[key] = previous.get(key) === null ? [] : JSON.parse(previous.get(key));
          }
          if (archive.reason === 'business_write') {
            for (const key of ['momo_expenses', 'momo_inventory', 'momo_crmNotes', 'momo_crmFormulas', 'momo_closeoutRecords', 'momo_servicesConfig']) {
              if (previous.get(key) != null) backup[key] = JSON.parse(previous.get(key));
            }
            backup.momo_servicesConfigUpdatedAt = previous.get('momo_servicesConfigUpdatedAt') || null;
            backup.schemaVersion = Number(previous.get('momo_data_schema_version')) || backup.schemaVersion;
          }
          if (previous.has('momo_operation_logs')) {
            backup.momo_operationLogs = previous.get('momo_operation_logs') === null ? [] : JSON.parse(previous.get('momo_operation_logs'));
          }
          return backup;
        },
        async persistCurrentStateStrict(servicesUpdatedAt = localStorage.getItem('momo_servicesConfigUpdatedAt'), options = {}) {
          this.reconcilePrepaidLedger();
          const entries = this.buildBusinessStorageEntries(servicesUpdatedAt);
          await this.writeProtectedStorageEntries(entries);
          if (options.queueCloud !== false) this.queueCloudSync();
          return true;
        },
        async saveOrders() {
          const previousOrders = safeParse(localStorage.getItem('momo_orders'), []);
          const previousCustomers = safeParse(localStorage.getItem('momo_customers'), []);
          const previousLedger = safeParse(localStorage.getItem('momo_prepaidLedger'), []);
          try {
            this.reconcilePrepaidLedger();
            await this.writeProtectedStorageEntries([
              ['momo_orders', JSON.stringify(this.orders)],
              ['momo_customers', JSON.stringify(this.customers)],
              ['momo_prepaidLedger', JSON.stringify(this.prepaidLedger)],
              ['momo_data_schema_version', String(this.dataSchemaVersion)]
            ]);
            this.queueCloudSync();
            return true;
          } catch (error) {
            this.orders = Array.isArray(previousOrders) ? previousOrders : [];
            this.customers = Array.isArray(previousCustomers) ? previousCustomers : [];
            this.prepaidLedger = Array.isArray(previousLedger) ? previousLedger : [];
            this.showToast('業績儲存失敗，畫面已回復上次完整版本；請立即匯出備份', 'error', 9000);
            throw error;
          }
        },
        saveExpenses() {
          const previous = safeParse(localStorage.getItem('momo_expenses'), []);
          try {
            this.writeLocalStorageAtomically([['momo_expenses', JSON.stringify(this.expenses)]]);
            this.queueCloudSync();
            return true;
          } catch (error) {
            this.expenses = Array.isArray(previous) ? previous : [];
            this.showToast('支出儲存失敗，畫面已回復上次完整版本；請立即匯出備份', 'error', 9000);
            throw error;
          }
        },
        saveInventory() {
          const previous = safeParse(localStorage.getItem('momo_inventory'), []);
          try {
            this.writeLocalStorageAtomically([['momo_inventory', JSON.stringify(this.inventory)]]);
            this.queueCloudSync();
            return true;
          } catch (error) {
            this.inventory = Array.isArray(previous) ? previous : [];
            this.showToast('庫存儲存失敗，畫面已回復上次完整版本；請立即匯出備份', 'error', 9000);
            throw error;
          }
        },
        saveServicesConfigOnly() {
          this.writeLocalStorageAtomically([['momo_servicesConfig', JSON.stringify(this.servicesConfig)]]);
          this.queueCloudSync();
          return true;
        },
        // Immediate save for CRM notes
        saveCrmNotesImmediately() {
          if (this.crmNotesTimer) {
            clearTimeout(this.crmNotesTimer);
            this.crmNotesTimer = null;
          }
          this.writeLocalStorageAtomically([['momo_crmNotes', JSON.stringify(this.crmNotes)]]);
          this.queueCloudSync();
          this.recordOperation('crm_note_update', '修改 CRM 備註', '已更新顧客補充紀錄');
        },
        ensureFormula(name) {
          if (!this.crmFormulas[name]) {
            this.crmFormulas[name] = { color: '', perm: '', hair: '', preference: '', caution: '', updatedAt: '' };
          }
          return this.crmFormulas[name];
        },
        setFormulaField(name, key, value) {
          const previous = safeParse(localStorage.getItem('momo_crmFormulas'), {});
          const formula = this.ensureFormula(name);
          formula[key] = value;
          formula.updatedAt = new Date().toLocaleDateString('sv-SE');
          try {
            this.writeLocalStorageAtomically([['momo_crmFormulas', JSON.stringify(this.crmFormulas)]]);
            this.queueCloudSync();
          } catch (error) {
            this.crmFormulas = previous;
            throw error;
          }
        },
        async saveCustomerProfile(customer) {
          if (!customer?.id) return;
          customer.name = String(customer.name || '').trim() || '未命名顧客';
          customer.gender = customer.gender || '女';
          customer.updatedAt = new Date().toISOString();
          this.orders.forEach(order => {
            if (order.customerId === customer.id) {
              order.customerName = customer.name;
              order.gender = customer.gender;
            }
          });
          this.prepaidLedger.forEach(entry => {
            if (entry.customerId === customer.id) entry.customerNameSnapshot = customer.name;
          });
          await this.saveOrders();
          this.recordOperation('customer_update', '修改顧客資料', `${customer.name} · ${customer.gender}`, { customerId: customer.id });
          this.runIntegrityCheck(false);
          this.showToast('顧客資料已更新');
        },
        toggleCustomerTag(customerId, tag) {
          if (!customerId || !tag) return;
          const formula = this.ensureFormula(customerId);
          const tags = Array.isArray(formula.tags) ? [...formula.tags] : [];
          const index = tags.indexOf(tag);
          if (index >= 0) tags.splice(index, 1);
          else tags.push(tag);
          formula.tags = tags;
          formula.updatedAt = new Date().toLocaleDateString('sv-SE');
          this.saveCrmFormulas(customerId);
          this.recordOperation('crm_tag_update', '修改顧客標籤', `${this.customerMap[customerId]?.name || customerId} · ${tag}`, { customerId });
        },
        mergeCustomerInto(sourceId, targetId) {
          if (!sourceId || !targetId || sourceId === targetId) {
            this.showToast('請先選擇要保留的顧客', 'error');
            return;
          }
          const source = this.rawCustomerMap[sourceId];
          const target = this.rawCustomerMap[targetId];
          if (!source || !target || source.archivedAt || source.mergedIntoCustomerId || target.archivedAt || target.mergedIntoCustomerId) {
            this.showToast('找不到要合併的顧客', 'error');
            return;
          }
          this.showConfirm(`確定把「${source.name}」合併到「${target.name}」嗎？舊顧客會封存，帳務只會新增轉移分錄，不會改寫歷史。`, async () => {
            const rollback = this.buildBackupData();
            const mergedAt = new Date().toISOString();
            const transferDate = new Date().toLocaleDateString('sv-SE');
            const createdLedgerEntries = [];
            const appendTransfer = payload => {
              const entry = this.appendPrepaidLedgerEntry(payload);
              if (entry) createdLedgerEntries.push(entry);
              return entry;
            };

            const orderLinkedGroups = new Map();
            this.prepaidLedger.forEach(entry => {
              if (entry.customerId !== sourceId || !entry.sourceOrderId) return;
              const date = /^\d{4}-\d{2}-\d{2}$/.test(String(entry.date || '')) ? entry.date : transferDate;
              const key = JSON.stringify([String(entry.sourceOrderId), date]);
              const group = orderLinkedGroups.get(key) || {
                sourceOrderId: String(entry.sourceOrderId),
                date,
                total: 0,
                latest: entry
              };
              group.total += Number(entry.signedAmount) || 0;
              group.latest = entry;
              orderLinkedGroups.set(key, group);
            });

            orderLinkedGroups.forEach(group => {
              const amount = Math.round(Number(group.total) || 0);
              if (!amount) return;
              const common = {
                bucket: group.latest?.bucket || (amount > 0 ? 'topup' : 'debit'),
                date: group.date,
                sourceOrderId: group.sourceOrderId,
                transferGroupId: this.generateStableId('xfer'),
                systemManaged: true,
                serviceName: group.latest?.serviceName || '顧客合併帳務轉移',
                paymentMethod: group.latest?.paymentMethod || '',
                note: `顧客合併轉移：${source.name} → ${target.name}`
              };
              appendTransfer({ ...common, customerId: sourceId, signedAmount: -amount, kind: 'adjustment' });
              appendTransfer({ ...common, customerId: targetId, signedAmount: amount, kind: 'adjustment' });
            });

            const sourceRemainingBalance = Math.round(this.prepaidLedger
              .filter(entry => entry.customerId === sourceId)
              .reduce((sum, entry) => sum + (Number(entry.signedAmount) || 0), 0));
            if (sourceRemainingBalance) {
              const common = {
                bucket: sourceRemainingBalance > 0 ? 'topup' : 'debit',
                date: transferDate,
                sourceOrderId: null,
                transferGroupId: this.generateStableId('xfer'),
                systemManaged: true,
                serviceName: '顧客合併餘額轉移',
                paymentMethod: '',
                note: `顧客合併餘額轉移：${source.name} → ${target.name}`
              };
              appendTransfer({ ...common, customerId: sourceId, signedAmount: -sourceRemainingBalance, kind: 'adjustment' });
              appendTransfer({ ...common, customerId: targetId, signedAmount: sourceRemainingBalance, kind: 'adjustment' });
            }

            // 歷史訂單保留原顧客 ID；CRM/KPI 查詢時透過合併鏈聚合到最終顧客。

            const sourceNote = String(this.crmNotes[sourceId] || '').trim();
            if (sourceNote) {
              this.crmNotes[targetId] = [this.crmNotes[targetId], `【合併自 ${source.name}】${sourceNote}`].filter(Boolean).join('\n');
            }

            const sourceFormula = this.crmFormulas[sourceId] || {};
            const targetFormula = this.ensureFormula(targetId);
            const mergeHistory = Array.isArray(targetFormula.mergeHistory) ? [...targetFormula.mergeHistory] : [];
            mergeHistory.push({
              sourceCustomerId: sourceId,
              sourceName: source.name,
              mergedAt,
              formula: MomoCore.cloneJsonValue(sourceFormula)
            });
            Object.entries(sourceFormula).forEach(([key, value]) => {
              if (key === 'mergeHistory' || key === 'updatedAt') return;
              if (key === 'tags') {
                const mergedTags = new Set([...(targetFormula.tags || []), ...(Array.isArray(value) ? value : [])]);
                targetFormula.tags = [...mergedTags];
              } else if (value && !targetFormula[key]) {
                targetFormula[key] = value;
              } else if (value && targetFormula[key] && JSON.stringify(value) !== JSON.stringify(targetFormula[key])) {
                const targetText = typeof targetFormula[key] === 'string' ? targetFormula[key] : JSON.stringify(targetFormula[key]);
                const sourceText = typeof value === 'string' ? value : JSON.stringify(value);
                targetFormula[key] = `${targetText}\n【合併自 ${source.name}】${sourceText}`;
              }
            });
            targetFormula.mergeHistory = mergeHistory;
            targetFormula.updatedAt = new Date().toLocaleDateString('sv-SE');

            delete this.crmNotes[sourceId];
            delete this.crmFormulas[sourceId];
            // 保留 A→B→C 的歷史鏈，不改寫已完成合併的指標；查詢時再解析到最終顧客。
            source.mergedIntoCustomerId = targetId;
            source.archivedAt = mergedAt;
            source.updatedAt = mergedAt;
            target.updatedAt = mergedAt;
            delete this.mergeTargetByCustomer[sourceId];
            this.expandedCrmCustomerName = targetId;

            try {
              await this.persistCurrentStateStrict(localStorage.getItem('momo_servicesConfigUpdatedAt'));
            } catch (error) {
              this.replaceBusinessStateFromBackup(rollback, true);
              this.showToast(`顧客合併失敗，原資料已保留：${error.message || error}`, 'error', 9000);
              return;
            }
            this.recordOperation('customer_merge', '合併顧客', `${source.name} → ${target.name} · 新增 ${createdLedgerEntries.length} 筆轉移分錄`, {
              sourceId,
              targetId,
              transferredLedgerEntryIds: createdLedgerEntries.map(entry => entry.id)
            });
            this.runIntegrityCheck(false);
            if (!this.manualCloudMode && this.cloudReady && this.authUser) {
              try {
                this.clearQueuedCloudSync();
                const synced = await this.pushCloudSnapshot();
                if (!synced) throw new Error(this.cloudMessage || '雲端同步尚未完成');
              } catch (error) {
                console.error('Cloud customer merge sync failed:', error);
                this.queueCloudSync(3000);
                this.showToast(`本機已合併，雲端同步稍後重試：${error.message}`, 'error', 8000);
                return;
              }
            }
            this.showToast(`已合併到 ${target.name}`);
          }, { title: '合併顧客資料', subtitle: `保留「${target.name}」，來源顧客封存供稽核`, tone: 'warning', confirmLabel: '確認合併', loadingLabel: '合併中…' });
        },
        saveCrmFormulas(name) {
          if (name && this.crmFormulas[name]) this.crmFormulas[name].updatedAt = new Date().toLocaleDateString('sv-SE');
          this.writeLocalStorageAtomically([['momo_crmFormulas', JSON.stringify(this.crmFormulas)]]);
          this.queueCloudSync();
          if (name) this.recordOperation('crm_update', '修改 CRM 配方/回訪', this.customerMap[name]?.name || name, { customerId: name });
        },
        collectOperationalIssues() {
          const issues = [];
          const push = (severity, code, message, target = {}) => {
            if (issues.length < 100) issues.push({ severity, code, message, ...target });
          };
          const orderKeyCounts = {};
          const orderKeyFirst = {};
          const startDate = this.pendingActionStartDate || '2026-07-01';
          const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));

          this.orders.forEach(order => {
            if (!order || !this.isOrderActive(order) || this.isBlockedSlot(order.customerName)) return;
            if (validDate(order.date) && order.date < startDate) return;
            const amount = Number(order.amount) || 0;
            const label = `${order.date || '未填日期'} ${order.customerName || '未知顧客'} ${order.serviceName || '未填服務'}`;
            const target = { tab: 'orders', orderId: order.id, customerId: order.customerId };
            const key = [order.date, order.customerId ? this.resolveMergedCustomerId(order.customerId) : this.normalizeCustomerName(order.customerName), order.serviceName, amount].join('|');
            if (!order.orderId || order.source !== 'google_calendar') {
              orderKeyCounts[key] = (orderKeyCounts[key] || 0) + 1;
              if (!orderKeyFirst[key]) orderKeyFirst[key] = order;
            }

            if (!order.paymentMethod) push('error', 'order_missing_payment', `${label} 缺少付款方式`, target);
            if (!this.isCorrectionSlip(order) && amount <= 0) push('error', 'order_zero_amount', `${label} 金額為 0，會影響報表`, target);
            if (this.isCorrectionSlip(order) && !amount) push('error', 'correction_zero_amount', `${label} 更正單金額不可為 0`, target);
            if (!this.isCorrectionSlip(order) && order.paymentMethod === '現金＋儲值扣款' && !(Number(order.cashAmount) > 0 && Number(order.cashAmount) < amount)) {
              push('error', 'order_invalid_mixed_payment', `${label} 混合付款現金金額不完整`, target);
            }
            if (order.paymentMethod === '儲值進帳' && !['現金', '轉帳'].includes(this.getTopupChannel(order))) {
              push('error', 'order_invalid_topup_channel', `${label} 儲值進帳缺少收款方式`, target);
            }
            if (order.paymentMethod !== '儲值進帳' && /儲值進帳|儲值入帳|充值|加值/.test(String(order.serviceName || ''))) {
              push('warning', 'topup_marked_as_service', `${label} 看起來像儲值，請確認付款方式`, target);
            }
            if (order.paymentMethod === '現金' && order.source === 'google_calendar' && !order.orderId && !order.sourceEventId) {
              push('warning', 'calendar_payment_default_cash', `${label} 可能是行事曆未標付款，系統預設現金`, target);
            }
          });

          Object.entries(orderKeyCounts).forEach(([key, count]) => {
            if (count > 1) {
              const [date, customerRef, serviceName] = key.split('|');
              push('warning', 'duplicate_same_day_order', `${date} ${customerRef} ${serviceName} 可能重複 ${count} 筆`, { tab: 'orders', orderId: orderKeyFirst[key]?.id, customerId: orderKeyFirst[key]?.customerId });
            }
          });

          Object.entries(this.prepaidTotalsByCustomer || {}).forEach(([customerId, totals]) => {
            if (Number(totals.balance) < 0) {
              const hasRecentLedger = (this.prepaidLedger || []).some(entry => this.resolveMergedCustomerId(entry.customerId) === customerId && validDate(entry.date) && entry.date >= startDate);
              if (!hasRecentLedger) return;
              const customer = this.customerMap[customerId];
              push('warning', 'negative_prepaid_balance', `${customer?.name || customerId} 儲值餘額為負數`, { tab: 'crm', customerId });
            }
          });

          Object.values(this.closeoutRecords || {}).forEach(record => {
            if (!record?.date) return;
            if (validDate(record.date) && record.date < startDate) return;
            if (Number(record.difference || 0) !== 0 && !String(record.note || '').trim()) {
              push('warning', `closeout_difference_no_note_${record.date}`, `${record.date} 打烊有差額但未填備註`, { tab: 'closeout', date: record.date });
            }
          });

          return issues;
        },
        goToAnomaly(issue) {
          if (!issue) return;
          if (issue.tab === 'crm' && issue.customerId) {
            this.goToCustomerCRM(issue.customerId);
            this.showToast('已跳到對應顧客 CRM', 'info');
            return;
          }
          if (issue.tab==='orders' || issue.tab==='expenses') {
            const order=issue.tab==='orders';
            const id=order ? issue.orderId : issue.expenseId;
            const row=(order ? this.orders : this.expenses).find(r=>r.id===id);
            if (!id) {
              this.activeTab=issue.tab;
              this.scrollToTopForNavigation();
              return;
            }
            if (!row || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(row.date))
              return this.showToast('找不到可定位的日期或紀錄，請重新檢查','warning');
            const samePage=this.activeTab===issue.tab;
            this.studioPick({kind:order?'order':'expense',item:row});
            if(order) {
              this.beginOrderDraft(row);
              this.expandedOrderId=id;
            } else {
              this.beginExpenseDraft(row);
              this.expandedExpenseId=id;
            }
            const reveal=()=>{
              if(this.activeTab!==issue.tab) return;
              const target=document.querySelector('[data-review-target="true"]');
              if(!target) return this.showToast('目前清單找不到這筆紀錄，請重新檢查','warning');
              target.scrollIntoView({block:'center'});
              this.showToast('已展開 '+row.date+' 的'+(order?'業績':'支出'),'info');
            };
            if(samePage) this.$nextTick(reveal);
            else this._reviewAfterEnter=reveal;
            return;
          }
          if (issue.tab === 'closeout') {
            this.openCloseoutSheet(issue.date || new Date().toLocaleDateString('sv-SE'));
            this.showToast('已開啟對應日期打烊');
            return;
          }
          this.activeTab = 'dashboard';
          this.scrollToTopForNavigation();
          this.showToast('已回到今日總覽', 'info');
        },
        handleHealthIssue(issue) {
          if (issue?.code === 'cloud_pull_blocked') return this.checkRemoteVersions();
          if (!issue) return;
          if (issue.code === 'calendar_connection_failed') {
            this.goToSafetySync();
            return;
          }
          if (issue.code === 'backup_due' || issue.code === 'backup_error' || issue.code === 'cloud_backup_empty' || issue.code === 'cloud_backup_missing_today') {
            this.safetyMaintenanceView = 'backup';
            this.safetyMaintenanceSection = 'maintenance';
            this.handleBackupReminderAction();
            return;
          }
          if (['cloud_backup_error', 'cloud_backup_less_than_local', 'cloud_backup_volume_drop', 'cloud_backup_count_drop'].includes(issue.code)) {
            this.activeTab = 'safety';
            this.safetyMaintenanceView = 'backup';
            this.safetyMaintenanceSection = 'maintenance';
            this.fetchCloudBackupList({ silent: false });
            return;
          }
          if (issue.code === 'pwa_update_available') {
            this.applyPwaUpdate();
            return;
          }
          if (issue.source === 'sync') {
            this.openSyncIssueModal(issue.code === 'unmatched_service_config' ? 'pricing' : 'all');
            return;
          }
          this.goToAnomaly(issue);
        },
        dataCorrectionCategoryLabel(category) {
          return {
            money: '金額付款',
            pricing: '價目服務',
            customers: '顧客資料',
            duplicates: '重複紀錄',
            integrity: '完整性'
          }[category] || '資料';
        },
        correctionReviewKey(item) {
          return JSON.stringify([this.authUser?.id || 'local', item.key]);
        },
        correctionReviewSignature(item) {
          return JSON.stringify([item.severity, item.message, item.affectedCount, item.date, item.amount, item.sourceEventId]);
        },
        isCorrectionReviewed(item) {
          return this.correctionReviews[this.correctionReviewKey(item)] === this.correctionReviewSignature(item);
        },
        setCorrectionReviewed(item, reviewed) {
          if (!item?.key) return;
          try {
            const storageKey = 'momohair.review-marks.v1';
            const marks = { ...safeParse(localStorage.getItem(storageKey), {}) };
            const key = this.correctionReviewKey(item);
            if (reviewed) marks[key] = this.correctionReviewSignature(item);
            else delete marks[key];
            localStorage.setItem(storageKey, JSON.stringify(marks));
            this.correctionReviews = marks;
            this.showToast(reviewed ? '已標為已處理，業績未變更' : '已放回待確認');
          } catch (error) {
            this.showToast('無法儲存處理狀態，清單未變更', 'error');
          }
        },
        async refreshDataCorrectionCenter(showResult = true) {
          if (this.dataCorrectionScanning) return;
          this.dataCorrectionScanning = true;
          try {
            await this.$nextTick();
            this.runIntegrityCheck(false);
            this.dataCorrectionShowAll = false;
            if (showResult) {
              const summary = this.dataCorrectionSummary;
              this.showToast(
                summary.total
                  ? `掃描完成：${summary.errorCount} 個錯誤、${summary.warningCount} 個提醒`
                  : '掃描完成，目前沒有待修正資料',
                summary.errorCount ? 'error' : summary.warningCount ? 'warning' : 'success',
                6500
              );
            }
          } finally {
            this.dataCorrectionScanning = false;
          }
        },
        openDuplicateCustomerGroup(group = {}) {
          const ids = Array.isArray(group.customerIds) ? group.customerIds : [];
          this.activeTab = 'crm';
          this.crmViewMode = 'customers';
          this.crmFilterMode = 'all';
          this.crmSortMode = 'name';
          this.crmVisibleLimit = Math.max(this.crmVisibleLimit || 20, 50);
          this.crmSearchQuery = String(group.displayName || group.normalizedName || '').trim();
          this.expandedCrmCustomerName = ids[0] || null;
          this.scrollToTopForNavigation();
          this.showToast(`找到 ${Math.max(2, Number(group.count) || ids.length)} 筆同名資料，請先比對紀錄，再選擇要保留的顧客`, 'warning', 7500);
        },
        handleDataCorrectionItem(item) {
          if (!item) return;
          if (item.action === 'pricing') {
            this.addUnmatchedServiceToConfig(item.payload || item);
            return;
          }
          if (item.action === 'customer_merge') {
            this.openDuplicateCustomerGroup(item.payload || item);
            return;
          }
          if (item.action === 'sync') {
            this.openSyncIssueModal(item.category === 'pricing' ? 'pricing' : item.category === 'money' ? 'money' : 'all');
            return;
          }
          const target = {
            ...(item.payload || item),
            tab: item.action === 'order' ? 'orders' : item.action === 'expense' ? 'expenses' : item.action === 'customer' ? 'crm' : (item.payload?.tab || item.tab),
            orderId: item.orderId || item.payload?.orderId,
            expenseId: item.expenseId || item.payload?.expenseId,
            customerId: item.customerId || item.payload?.customerId || item.customerIds?.[0]
          };
          if (target.tab) {
            this.goToAnomaly(target);
            return;
          }
          this.showToast('此問題沒有可安全自動定位的欄位，請先重新掃描後查看完整性說明', 'warning', 7000);
        },
        expenseWarnings(expense, periodTotal = this.expensesSummary?.total || 0) {
          if (expense.accruedSalary || expense.accruedFixed) return [];
          const amount = Number(expense?.amount) || 0;
          const notes = String(expense?.notes || '').trim();
          const warnings = [];
          if (!expense?.category) warnings.push({ code: 'missing_category', label: '未分類', tone: 'error' });
          if (!notes) warnings.push({ code: 'missing_note', label: '缺備註', tone: 'warn' });
          if (expense?.category === '其他' && notes.length < 3) warnings.push({ code: 'other_note_short', label: '其他需說明', tone: 'warn' });
          if (amount >= 10000) warnings.push({ code: 'large_amount', label: '大額', tone: 'warn' });
          if (periodTotal > 0 && amount / periodTotal >= 0.5 && amount >= 3000) warnings.push({ code: 'dominant_amount', label: '占比高', tone: 'info' });
          if (expense?.date && expense.date > new Date().toLocaleDateString('sv-SE')) warnings.push({ code: 'future_date', label: '未來日期', tone: 'error' });
          return warnings;
        },
        goToExpense(expenseId) {
          if (!expenseId) return;
          const expense = this.expenses.find(item => item.id === expenseId);
          if (!expense) return;
          this.activeTab = 'expenses';
          this.expenseSearchQuery = '';
          this.expenseFilterCategory = 'All';
          this.collapsedExpenseDates = { ...this.collapsedExpenseDates, [expense.date]: false };
          this.beginExpenseDraft(expense);
          this.expandedExpenseId = expenseId;
          this.scrollToTopForNavigation();
        },
        applyExpensePreset(preset, { openForm = true } = {}) {
          if (!preset || !this.expensePresetDefaults) return;
          const amount = Number(preset.suggestedAmount ?? preset.amount) || 0;
          const values={category:preset.category || '其他',amount:amount>0?amount:null,notes:preset.notes || ''};
          let kept=false;
          for(const [field,value] of Object.entries(values)){
            if(this.newExpense[field]!==this.expensePresetDefaults[field]){kept=true;continue;}
            this.newExpense[field]=value;
            this.expensePresetDefaults[field]=value;
          }
          this.expenseLink='';
          if (openForm) this.showExpenseForm = true;
          this.showToast(kept?'已保留手填欄位，請核對分類與金額':`已帶入：${preset.label || preset.category}`, 'info');
        },
        touchExpenseField(field){
          if(this.expensePresetDefaults) delete this.expensePresetDefaults[field];
          if(this.expensePresetDefaults && (field==='category' || field==='date')) {
            this.$nextTick(()=>{
              if(!this.matchingFixed.some(e=>e.id===this.expenseLink)) this.expenseLink='';
            });
          }
        },
        expenseTemplateAmountText(template) {
          if (Number(template?.suggestedAmount) > 0) return `帶入 NT$ ${this.formatNumber(template.suggestedAmount)}`;
          return '金額手動輸入';
        },
        expenseTemplateHintText(template) {
          if (!template) return '';
          if (template.lastDate && template.reuseLastAmount && Number(template.suggestedAmount) > 0) return `${template.lastDate} 的金額，可再修改`;
          if (template.lastDate && Number(template.lastAmount) > 0) return `上次 ${template.lastDate} · NT$ ${this.formatNumber(template.lastAmount)}`;
          return template.hint || template.notes || '套用後可修改';
        },
        loadCloseoutFormForDate() {
          const date = this.closeoutDate || new Date().toLocaleDateString('sv-SE');
          const record = this.closeoutRecords[date];
          this.closeoutOpeningCash = record ? Math.max(0, Number(record.openingCash) || 0) : 0;
          this.closeoutCashCount = record ? record.countedCash : null;
          this.closeoutNote = record ? (record.note || '') : '';
        },
        openCloseoutSheet(date = new Date().toLocaleDateString('sv-SE')) {
          this.showMobileMorePages = false;
          this.closeoutDate = date;
          this.loadCloseoutFormForDate();
          this.showCloseoutSheet = true;
        },
        openExpenseFormForToday() {
          this.activeTab = 'expenses';
          if(!this.newExpenseDraftDirty) this.newExpense.date=this.operatingToday;
          this.showExpenseForm = true;
        },
        saveSelectedCloseout() {
          const openingCash = Number(this.closeoutOpeningCash) || 0;
          if (!Number.isSafeInteger(openingCash) || openingCash < 0) {
            this.showToast('開店零用金必須是 0 以上的整數', 'error');
            return false;
          }
          if (this.closeoutCashCount === null || this.closeoutCashCount === '') {
            this.showToast('請先輸入實際盤點現金', 'error');
            return false;
          }
          const countedCash = Number(this.closeoutCashCount);
          if (!Number.isSafeInteger(countedCash) || countedCash < 0) {
            this.showToast('實際盤點現金必須是 0 以上的整數', 'error');
            return false;
          }
          const date = this.closeoutDate || new Date().toLocaleDateString('sv-SE');
          const totals = this.selectedCloseout;
          const difference = countedCash - totals.expectedCash;
          const wasUpdate = Boolean(this.closeoutRecords[date]);
          const previous = wasUpdate ? MomoCore.cloneJsonValue(this.closeoutRecords[date]) : null;
          this.closeoutRecords[date] = {
            date,
            openingCash: totals.openingCash,
            expectedCash: totals.expectedCash,
            countedCash,
            difference,
            cash: totals.cash,
            transfer: totals.transfer,
            prepaidOut: totals.prepaidOut,
            prepaidIn: totals.prepaidIn,
            cashPrepaidIn: totals.cashPrepaidIn,
            transferPrepaidIn: totals.transferPrepaidIn,
            serviceRevenue: totals.serviceRevenue,
            actualCashIn: totals.actualCashIn,
            cashExpenses: totals.cashExpenses,
            expenses: totals.expenses,
            netProfit: totals.netProfit,
            ordersCount: totals.ordersCount,
            serviceOrdersCount: totals.serviceOrdersCount,
            topupCount: totals.topupCount,
            note: this.closeoutNote.trim(),
            completedAt: new Date().toISOString()
          };
          try {
            this.writeLocalStorageAtomically([['momo_closeoutRecords', JSON.stringify(this.closeoutRecords)]]);
          } catch (error) {
            if (previous) this.closeoutRecords[date] = previous;
            else delete this.closeoutRecords[date];
            this.showToast(`打烊儲存失敗，原鎖帳狀態已保留：${error.message || error}`, 'error', 9000);
            return false;
          }
          this.queueCloudSync();
          this.recordOperation('closeout_save', wasUpdate ? '更新打烊' : '完成打烊', `${date} 應有 NT$ ${this.formatNumber(totals.expectedCash)} · 實點 NT$ ${this.formatNumber(this.closeoutCashCount)} · 差額 ${difference > 0 ? '+' : ''}NT$ ${this.formatNumber(difference)}`);
          this.showToast(difference === 0 ? `${date} 打烊完成，現金帳實相符` : `${date} 打烊已記錄，差額 NT$ ${this.formatNumber(difference)}`,
            difference === 0 ? 'success' : 'warning', 5000);
          return true;
        },
        saveTodayCloseout() {
          this.closeoutDate = new Date().toLocaleDateString('sv-SE');
          this.saveSelectedCloseout();
        },
        async completeCloseoutFromSheet() {
          if (this.formActionBusy.closeout) return;
          this.formActionBusy.closeout = true;
          await this.$nextTick();
          try {
            const saved = this.saveSelectedCloseout();
            if (saved) this.showCloseoutSheet = false;
          } finally {
            this.formActionBusy.closeout = false;
          }
        },
        buildCloseoutSummary(record = this.todayCloseoutRecord) {
          if (!record) return '';
          const diff = Number(record.difference) || 0;
          const line = [
            `摸摸頭 momohair 打烊摘要 ${record.date}`,
            `開店零用金：NT$ ${this.formatNumber(record.openingCash || 0)}`,
            `服務營收：NT$ ${this.formatNumber(record.serviceRevenue)}`,
            `現金收入：NT$ ${this.formatNumber(record.cash || 0)}`,
            `轉帳收入：NT$ ${this.formatNumber(record.transfer || 0)}`,
            `儲值扣款：NT$ ${this.formatNumber(record.prepaidOut || 0)}`,
            `儲值進帳：NT$ ${this.formatNumber(record.prepaidIn || 0)}（現金 ${this.formatNumber(record.cashPrepaidIn || 0)}／轉帳 ${this.formatNumber(record.transferPrepaidIn || 0)}）`,
            `今日支出：NT$ ${this.formatNumber(record.expenses)}`,
            `抽屜現金支出：NT$ ${this.formatNumber(record.cashExpenses || 0)}`,
            `工作室淨利：NT$ ${this.formatNumber(record.netProfit ?? ((record.serviceRevenue || 0) - (record.expenses || 0)))}`,
            `應有現金：NT$ ${this.formatNumber(record.expectedCash)}`,
            `實點現金：NT$ ${this.formatNumber(record.countedCash)}`,
            `帳實差額：${diff > 0 ? '+' : ''}NT$ ${this.formatNumber(diff)}`,
            `服務筆數：${record.serviceOrdersCount ?? record.ordersCount ?? 0} 筆`
          ];
          if (record.note) line.push(`備註：${record.note}`);
          return line.join('\n');
        },
        copyTextToClipboard(text, successMessage = '已複製') {
          if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(text).then(() => this.showToast(successMessage));
          } else {
            const input = document.createElement('textarea');
            input.value = text;
            document.body.appendChild(input);
            input.select();
            document.execCommand('copy');
            input.remove();
            this.showToast(successMessage);
          }
        },
        copyCloseoutSummary(record = null) {
          const text = this.buildCloseoutSummary(record || this.selectedCloseoutRecord || this.todayCloseoutRecord);
          if (!text) {
            this.showToast('尚未建立此日期打烊摘要', 'warning');
            return;
          }
          this.copyTextToClipboard(text, '打烊摘要已複製');
        },
        buildCloseoutDraftRecord() {
          const totals = this.selectedCloseout;
          const counted = this.closeoutCashCount === null || this.closeoutCashCount === '' ? null : Number(this.closeoutCashCount);
          const expected = totals.expectedCash;
          return {
            date: this.closeoutDate || new Date().toLocaleDateString('sv-SE'),
            openingCash: totals.openingCash,
            expectedCash: expected,
            countedCash: counted ?? expected,
            difference: counted === null ? 0 : counted - expected,
            cash: totals.cash,
            transfer: totals.transfer,
            prepaidOut: totals.prepaidOut,
            prepaidIn: totals.prepaidIn,
            cashPrepaidIn: totals.cashPrepaidIn,
            transferPrepaidIn: totals.transferPrepaidIn,
            serviceRevenue: totals.serviceRevenue,
            actualCashIn: totals.actualCashIn,
            cashExpenses: totals.cashExpenses,
            expenses: totals.expenses,
            netProfit: totals.netProfit,
            ordersCount: totals.ordersCount,
            serviceOrdersCount: totals.serviceOrdersCount,
            topupCount: totals.topupCount,
            note: String(this.closeoutNote || '').trim()
          };
        },
        setCloseoutCashToExpected() {
          this.closeoutCashCount = this.selectedCloseout.expectedCash;
          this.showToast('已帶入應有現金', 'info');
        },
        copyCloseoutDraftSummary() {
          this.copyTextToClipboard(this.buildCloseoutSummary(this.buildCloseoutDraftRecord()), '目前打烊摘要已複製');
        },
        copyMonthlySettlementSummary() {
          const s = this.monthlySettlementSummary;
          const p = this.monthlyPrepaidReconciliation;
          const completeness = this.monthlyReportCompleteness;
          const lines = [
            `摸摸頭 momohair 月結摘要 ${s.label}`,
            `服務 ${s.ordersCount} 筆，${this.settlementAttendance.label}${this.settlementAttendance.note ? '（' + this.settlementAttendance.note + '）' : ''}`,
            `營業額：NT$ ${this.formatNumber(s.serviceRevenue)}（${s.ordersCount} 筆，客單 NT$ ${this.formatNumber(s.avgTicket)}）`,
            `支出：NT$ ${this.formatNumber(s.expenses)}`,
            `淨利：NT$ ${this.formatNumber(s.netProfit)}（淨利率 ${this.marginText(s.serviceRevenue,s.expenses,s.netProfit)}）`,
            `現金入帳：NT$ ${this.formatNumber(s.cashIn)}`,
            `轉帳入帳：NT$ ${this.formatNumber(s.transferIn)}`,
            `儲值扣款：NT$ ${this.formatNumber(s.prepaidOut)}`,
            `儲值進帳：NT$ ${this.formatNumber(s.prepaidIn)}`,
            `月結口徑：${s.settlementBasis}`,
            `儲值對帳：期初 NT$ ${this.formatNumber(p.openingBalance)} + 進帳 NT$ ${this.formatNumber(p.topupIn)} - 扣款 NT$ ${this.formatNumber(p.debitOut)} + 調整 NT$ ${this.formatNumber(p.adjustments)} = 期末 NT$ ${this.formatNumber(p.closingBalance)}`,
            `月結狀態：${completeness.label}`
          ];
          this.copyTextToClipboard(lines.join('\n'), '月結摘要已複製');
        },
        addDaysToDate(date, days) {
          if (!date) return '';
          const parsed = new Date(`${date}T00:00:00`);
          if (Number.isNaN(parsed.getTime())) return '';
          parsed.setDate(parsed.getDate() + (Number(days) || 0));
          return parsed.toLocaleDateString('sv-SE');
        },
        getCustomerReturnCycleDays(serviceName = '') {
          return MomoCore.classifyCrmServiceCycle(serviceName).days;
        },
        getCustomerReturnStatus({ count = 0, daysSinceLastVisit = 0, revisitDays = 60, prepaidDormant = false } = {}) {
          const days = Math.max(0, Number(daysSinceLastVisit) || 0);
          const cycle = Math.max(1, Number(revisitDays) || 60);
          const progress = Math.min(200, Math.round(days / cycle * 100));
          if (!count) {
            return {
              group: 'new',
              label: '尚無消費',
              reason: '已建顧客資料，但還沒有服務紀錄。',
              className: 'bg-slate-50 text-slate-600 border-slate-200',
              progress,
              urgency: 0
            };
          }
          if (days > cycle && prepaidDormant) {
            return {
              group: 'prepaidDormant',
              label: '儲值久未來',
              reason: `仍有儲值餘額，且已 ${days} 天未消費。`,
              className: 'bg-violet-50 text-violet-700 border-violet-200',
              progress,
              urgency: 5
            };
          }
          if (days > cycle && days >= 180) {
            return {
              group: 'dormant',
              label: '180天沉睡',
              reason: `距上次消費 ${days} 天，屬長期未回流。`,
              className: 'bg-rose-50 text-rose-600 border-rose-200',
              progress,
              urgency: 4
            };
          }
          if (days > cycle && days >= 90) {
            return {
              group: 'inactive',
              label: '90天未回',
              reason: `距上次消費 ${days} 天，回流節奏明顯變慢。`,
              className: 'bg-amber-50 text-amber-700 border-amber-200',
              progress,
              urgency: 3
            };
          }
          if (days > cycle) {
            return {
              group: 'overdue',
              label: '超過週期',
              reason: `已超過常見 ${cycle} 天整理週期 ${days - cycle} 天。`,
              className: 'bg-orange-50 text-orange-700 border-orange-200',
              progress,
              urgency: 2
            };
          }
          if (days >= Math.round(cycle * 0.8)) {
            return {
              group: 'upcoming',
              label: '快到週期',
              reason: `距常見 ${cycle} 天週期還有 ${Math.max(0, cycle - days)} 天。`,
              className: 'bg-sky-50 text-sky-700 border-sky-200',
              progress,
              urgency: 1
            };
          }
          return {
            group: count===1?'first':count===2?'returned':'stable',
            label: count===1?'初次來店':count===2?'二訪':'穩定回流',
            reason: `仍在常見 ${cycle} 天週期內。`,
            className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            progress,
            urgency: 0
          };
        },
        compactFormulaSummary(formula = {}, note = '') {
          const chunks = [
            formula.color ? `染：${formula.color}` : '',
            formula.perm ? `燙：${formula.perm}` : '',
            formula.hair ? `髮況：${formula.hair}` : '',
            formula.preference ? `喜好：${formula.preference}` : '',
            formula.caution ? `注意：${formula.caution}` : ''
          ].filter(Boolean);
          if (chunks.length) return chunks.slice(0, 3).join('｜');
          const cleanNote = String(note || '').replace(/\s+/g, ' ').trim();
          return cleanNote ? cleanNote.slice(0, 28) : '尚未建立配方';
        },
        copyCustomerBrief(cust) {
          const prepaidStatus = cust.prepaidDormant ? '儲值久未來' : cust.prepaidLow ? '餘額偏低' : '正常';
          const lines = [
            `${cust.name}｜${cust.gender || '未填性別'}｜${cust.count} 次消費｜${cust.valueTierLabel}｜${cust.returnLabel}`,
            `最近：${cust.lastDate || '未填'} ${cust.lastService || '未填服務'}`,
            `週期：${cust.revisitDays} 天｜預估回流日：${cust.returnDueDate || '尚無'}`,
            `工時產值：${cust.workHourYield ? `NT$ ${this.formatNumber(cust.workHourYield)}/hr` : '尚無'}（${cust.workTimeBasis}）`,
            `儲值：NT$ ${this.formatNumber(cust.prepaidBalance)}（${prepaidStatus}）`,
            `配方：${cust.formulaSummary || '尚未建立配方'}`
          ];
          if (cust.contact) lines.push(`聯絡：${cust.contact}`);
          this.copyTextToClipboard(lines.join('\n'), '顧客摘要已複製');
        },
        copyCalendarCustomerId(cust) {
          const id = cust?.profileId || cust?.id;
          if (!id) {
            this.showToast('找不到 Customer ID', 'error');
            return;
          }
          this.copyTextToClipboard(`Customer ID: ${id}`, 'Calendar Customer ID 已複製');
        },
        dismissIosGuide() {
          this.showIosGuide = false;
          localStorage.setItem('momo_ios_guide_dismissed', '1');
        },

        normalizeSyncServiceKey(value) {
          return String(value || '')
            .replace(/\[.*?\]/g, ' ')
            .replace(/（.*?）/g, ' ')
            .replace(/\(.*?\)/g, ' ')
            .replace(/\s*\+\s*/g, '+')
            .replace(/\s+/g, '')
            .trim()
            .toLowerCase();
        },
        syncIssueFilters() {
          return [
            { key: 'all', label: '全部', count: this.syncIssueSummary.total },
            { key: 'pricing', label: '價目表', count: this.syncIssueSummary.pricing },
            { key: 'money', label: '金額付款', count: this.syncIssueSummary.money },
            { key: 'locked', label: '鎖帳', count: this.syncIssueSummary.locked },
            { key: 'backup', label: '備份', count: this.syncIssueSummary.backup },
            { key: 'missing_event_id', label: '事件ID', count: this.syncIssueSummary.missingEventId }
          ].filter(filter => filter.key === 'all' || filter.count > 0);
        },
        syncIssueTypeLabel(type) {
          return ({
            unmatched_service_config: '價目表未匹配',
            zero_amount: '金額為 0',
            invalid_payment: '付款方式異常',
            invalid_mixed_payment: '混合付款異常',
            date_locked: '已鎖帳跳過',
            cancelled_locked: '取消事件已鎖帳',
            missing_event_id: '缺少 Event ID',
            invalid_required_fields: '必要欄位缺失',
            customer_create_failed: '顧客建立失敗',
            blocked_slot: '封鎖時段',
            missing_description: '缺少描述',
            booked_description_cleared: '已入帳預約的描述被清空',
            calendar_source_difference: '新行事曆與原帳不同',
            missing_order_id: '缺少 Order ID',
            duplicate_event: '重複事件',
            cloud_backup_error: '雲端備份異常',
            cloud_backup_empty: '尚無雲端備份',
            cloud_backup_missing_today: '今日備份缺少',
            cloud_backup_less_than_local: '備份筆數偏低',
            cloud_backup_volume_drop: '備份量下降',
            cloud_backup_count_drop: '分類筆數下降',
            backup_error: '備份失敗',
            backup_due: '備份提醒'
          })[type] || type || '同步提醒';
        },
        syncIssueSeverityClass(severity) {
          return severity === 'error'
            ? 'bg-rose-50 text-rose-600 border border-rose-100'
            : 'bg-amber-50 text-amber-700 border border-amber-100';
        },
        isBackupIssueType(type) {
          return /^cloud_backup_|^backup_/.test(String(type || ''));
        },
        toggleSafetyAdvanced() {
          const open = ['advanced', 'sync'].includes(this.safetyMaintenanceSection);
          this.safetyMaintenanceSection = open ? '' : 'advanced';
          this.safetyMaintenanceView = 'backup';
        },
        toggleSafetyMaintenanceSection(section) {
          const allowed = ['sync', 'maintenance'];
          const next = allowed.includes(section) ? section : '';
          const activeSection = this.safetyMaintenanceSection === next ? (next === 'sync' ? 'advanced' : '') : next;
          this.safetyMaintenanceSection = activeSection;
          if (activeSection !== 'sync') this.syncIssueFilter = 'all';
          if (activeSection !== 'maintenance') {
            this.safetyShowAllCloudBackups = false;
            this.safetyLocalSnapshotLimit = 5;
          } else if (this.authUser && !this.cloudBackupsNextId && this.cloudBackupStatus === 'idle') this.fetchCloudBackupList({ silent: true });
        },
        setSafetyMaintenanceView(view) {
          this.safetyMaintenanceView = ['backup', 'system'].includes(view) ? view : 'backup';
          this.safetyShowAllCloudBackups = false;
          this.safetyLocalSnapshotLimit = 5;
        },
        async handleBackupSyncIssue(issue = {}) {
          this.showSyncIssueModal = false;
          this.safetyMaintenanceView = 'backup';
          this.safetyMaintenanceSection = 'maintenance';
          if (['cloud_backup_error', 'cloud_backup_count_drop', 'cloud_backup_volume_drop', 'cloud_backup_less_than_local'].includes(issue.type)) {
            this.activeTab = 'safety';
            await this.fetchCloudBackupList({ silent: false });
            return;
          }
          await this.handleBackupReminderAction();
        },
        openSyncIssueModal(filter = 'all') {
          this.syncIssueFilter = filter || 'all';
          this.showSyncIssueModal = true;
        },
        goToSafetySync(filter = 'all') {
          this.activeTab = 'safety';
          this.syncIssueFilter = filter || 'all';
          this.safetyMaintenanceView = 'backup';
          this.safetyMaintenanceSection = filter === 'backup' ? 'maintenance' : 'sync';
          this.showMobileTools = false;
          this.scrollToTopForNavigation();
        },
        async handleHomeAttentionItem(item = {}) {
          if (item.action === 'retry_sync') {
            await this.retryCalendarSync();
            return;
          }
          if (item.action === 'backup') {
            this.goToSafetySync('backup');
            await this.handleBackupReminderAction();
            return;
          }
          if (item.action === 'safety') {
            this.goToSafetySync('all');
            this.runSystemStatusCheck(false);
            return;
          }
          if (item.action === 'sync') {
            this.goToSafetySync(item.filter || 'all');
            this.openSyncIssueModal(item.filter || 'all');
            return;
          }
          if (item.action === 'pricing') {
            this.goToSafetySync('pricing');
            return;
          }
          this.goToAnomaly(item.issue || item);
        },
        addUnmatchedServiceToConfig(row = {}) {
          const serviceName = String(row.serviceName || row.name || row.message || '').trim();
          if (!serviceName) {
            this.showToast('找不到可加入的服務名稱', 'error');
            return;
          }
          this.tempServicesConfig = JSON.parse(JSON.stringify(this.servicesConfig || []));
          this.serviceConfigSearchQuery = '';
          const key = this.normalizeSyncServiceKey(serviceName);
          const exists = this.tempServicesConfig.some(service => this.normalizeSyncServiceKey(service.name) === key);
          if (!exists) {
            this.tempServicesConfig.push({
              name: serviceName,
              duration: Number(row.duration) || 60,
              price: Number(row.price) || 0
            });
          }
          this.serviceConfigSearchQuery = serviceName;
          this.showServiceConfigModal = true;
          this.showSyncIssueModal = false;
          this.showToast(exists ? '此服務已在價目表中' : '已加入價目表，請補上定價與時長', 'info');
        },
        openOrderFromSyncIssue(issue = {}) {
          this.showSyncIssueModal = false;
          this.activeTab = 'orders';
          this.ordersFilterCategory = 'All';
          this.ordersFilterPayment = 'All';
          this.ordersSearchQuery = issue.customerName || issue.serviceName || '';
          this.expandedOrderId = issue.orderId || null;
          this.scrollToTopForNavigation();
        },
        normalizeMinutes(value) {
          const minutes = Math.round(Number(value) || 0);
          return minutes > 0 ? minutes : null;
        },
        getOrderActualMinutes(order) {
          return this.normalizeMinutes(order?.actualDurationMinutes)
            || this.normalizeMinutes(order?.durationMinutes);
        },
        migrateLegacyCalendarActualDurations(fromSchemaVersion = 1) {
          if (Number(fromSchemaVersion) >= 3) return 0;
          let migrated = 0;
          (this.orders || []).forEach(order => {
            if (order?.source !== 'google_calendar' || order.actualDurationSource) return;
            const actual = this.normalizeMinutes(order.actualDurationMinutes);
            const scheduled = this.normalizeMinutes(order.calendarDurationMinutes);
            if (!actual || !scheduled || actual !== scheduled) return;
            order.actualDurationMinutes = null;
            if (this.normalizeMinutes(order.durationMinutes) === scheduled) order.durationMinutes = null;
            order.actualDurationSource = 'legacy_calendar_schedule_removed';
            migrated += 1;
          });
          return migrated;
        },
        formatHours(value) {
          const hours = Math.round((Number(value) || 0) * 10) / 10;
          return Number.isInteger(hours) ? String(hours) : hours.toFixed(1);
        },
        formatMinutesCompact(value) {
          const minutes = Math.round(Number(value) || 0);
          if (minutes <= 0) return '未設定';
          const hours = Math.floor(minutes / 60);
          const rest = minutes % 60;
          if (!hours) return `${rest}分`;
          return rest ? `${hours}小時${rest}分` : `${hours}小時`;
        },
        formatMinuteDelta(value) {
          if (value === null || value === undefined || value === '') return '無對照';
          const minutes = Math.round(Number(value) || 0);
          if (minutes === 0) return '等同標準';
          return `${minutes > 0 ? '+' : ''}${minutes} 分`;
        },
        serviceYieldLevel(value) {
          const yieldPerHour = Number(value) || 0;
          return yieldPerHour >= 1600 ? '高效' : yieldPerHour >= 1000 ? '穩定' : '待優化';
        },
        buildServiceYieldRows(orders = []) {
          const serviceMap = {};
          (orders || [])
            .filter(o => this.isOrderActive(o) && !this.isCorrectionSlip(o) && o.paymentMethod !== '儲值進帳' && o.customerName && !this.isBlockedSlot(o.customerName))
            .forEach(o => {
              const serviceName = o.serviceName || '未填服務';
              const standardMinutes = this.getServiceMinutes(serviceName);
              const actualMinutes = this.getOrderActualMinutes(o);

              if (!serviceMap[serviceName]) {
                serviceMap[serviceName] = {
                  serviceName,
                  totalAmount: 0,
                  standardAmount: 0,
                  actualAmount: 0,
                  count: 0,
                  standardMinutesTotal: 0,
                  actualMinutesTotal: 0,
                  standardMatchedCount: 0,
                  actualMatchedCount: 0,
                  items: []
                };
              }
              const row = serviceMap[serviceName];
              const amount = Number(o.amount) || 0;
              row.totalAmount += amount;
              row.count += 1;
              row.items.push({ amount, actualMinutes, standardMinutes });
              if (standardMinutes) {
                row.standardMinutesTotal += standardMinutes;
                row.standardMatchedCount += 1;
                row.standardAmount += amount;
              }
              if (actualMinutes) {
                row.actualMinutesTotal += actualMinutes;
                row.actualMatchedCount += 1;
                row.actualAmount += amount;
              }
            });

          return Object.values(serviceMap)
            .map(item => {
              const effective = MomoCore.calculateEffectiveTimeYield(item.items);
              const standardHours = item.standardMinutesTotal / 60;
              const actualHours = item.actualMinutesTotal / 60;
              const effectiveHours = effective.effectiveMinutes / 60;
              const standardYieldPerHour = standardHours > 0 ? Math.round(item.standardAmount / standardHours) : 0;
              const actualYieldPerHour = actualHours > 0 ? Math.round(item.actualAmount / actualHours) : 0;
              const yieldPerHour = effective.hourlyYield || 0;
              const minutesPerService = item.standardMatchedCount
                ? Math.round(item.standardMinutesTotal / item.standardMatchedCount)
                : 0;
              const actualMinutesPerService = item.actualMatchedCount
                ? Math.round(item.actualMinutesTotal / item.actualMatchedCount)
                : 0;
              const averageMinutes = effective.coveredCount
                ? Math.round(effective.effectiveMinutes / effective.coveredCount)
                : 0;
              const averageAmount = item.count ? Math.round(item.totalAmount / item.count) : 0;
              const actualCoverage = item.count ? Math.round(item.actualMatchedCount / item.count * 100) : 0;
              const standardCoverage = item.count ? Math.round(item.standardMatchedCount / item.count * 100) : 0;
              const durationDeltaMinutes = actualMinutesPerService && minutesPerService
                ? actualMinutesPerService - minutesPerService
                : null;
              const durationDeltaPercent = durationDeltaMinutes !== null && minutesPerService
                ? Math.round(durationDeltaMinutes / minutesPerService * 100)
                : null;
              const confidenceTone = actualCoverage >= 80 ? 'ok' : actualCoverage > 0 ? 'warn' : 'low';
              const confidenceLabel = actualCoverage >= 80
                ? '高可信'
                : actualCoverage > 0
                  ? '部分實際'
                  : '標準估算';
              const timeBasisLabel = effective.mode === 'actual'
                ? '實際工時'
                : effective.mode === 'mixed'
                  ? '混合工時'
                  : effective.mode === 'standard'
                    ? '標準時長'
                    : '工時缺漏';
              const { items, ...publicItem } = item;
              return {
                ...publicItem,
                averageAmount,
                minutesPerService,
                actualMinutesPerService,
                averageMinutes,
                totalHours: standardHours,
                actualHours,
                effectiveHours,
                timedCount: effective.coveredCount,
                effectiveAmount: effective.coveredAmount,
                effectiveCoverage: Math.round(effective.coverageRate * 100),
                standardYieldPerHour,
                actualYieldPerHour,
                yieldPerHour,
                level: this.serviceYieldLevel(yieldPerHour),
                actualCoverage,
                standardCoverage,
                durationDeltaMinutes,
                durationDeltaPercent,
                confidenceTone,
                confidenceLabel,
                timeBasisLabel
              };
            })
            .sort((a, b) => b.yieldPerHour - a.yieldPerHour);
        },
        buildYieldSummary(items = [], serviceOrders = []) {
          const eligibleOrders = (serviceOrders || []).filter(order => this.isOrderActive(order) && !this.isCorrectionSlip(order) && order.paymentMethod !== '儲值進帳');
          const timedOrders = eligibleOrders.map(order => ({
            serviceName: order.serviceName,
            amount: Number(order.amount) || 0,
            actualMinutes: this.getOrderActualMinutes(order),
            standardMinutes: this.getServiceMinutes(order.serviceName)
          }));
          const effective = MomoCore.calculateEffectiveTimeYield(timedOrders);
          const totalAmount = eligibleOrders.reduce((sum, order) => sum + (Number(order.amount) || 0), 0);
          const standardHours = items.reduce((sum, item) => sum + (Number(item.totalHours) || 0), 0);
          const actualHours = items.reduce((sum, item) => sum + (Number(item.actualHours) || 0), 0);
          const serviceRevenue = totalAmount;
          const actualAmount = timedOrders.reduce((sum, order) => sum + (order.actualMinutes ? order.amount : 0), 0);
          const actualAverage = actualHours > 0 ? Math.round(actualAmount / actualHours) : 0;
          const standardAmount = timedOrders.reduce((sum, order) => sum + (order.standardMinutes ? order.amount : 0), 0);
          const standardAverage = standardHours > 0 ? Math.round(standardAmount / standardHours) : 0;
          const unmatched = new Map();
          for (const order of timedOrders) {
            if (order.standardMinutes) continue;
            const name = MomoCore.normalizeServiceName(order.serviceName) || '未填服務';
            if (!unmatched.has(name)) {
              const missingParts = name.includes('+')
                ? [...new Set(name.split('+').filter(part => part && !this.getServiceMinutes(part)))]
                : [];
              unmatched.set(name, { name, missingParts, missingCount: 0, actualCount: 0 });
            }
            const row = unmatched.get(name);
            if (order.actualMinutes) row.actualCount++;
            else row.missingCount++;
          }
          const missingStandardRows = Array.from(unmatched.values()).sort((a, b) =>
            b.missingCount - a.missingCount || b.actualCount - a.actualCount || a.name.localeCompare(b.name, 'zh-TW'));
          const timeBasisLabel = effective.mode === 'actual'
            ? '實際工時'
            : effective.mode === 'mixed'
              ? '混合工時'
              : effective.mode === 'standard'
                ? '標準工時'
                : '工時未設定';
          return {
            average: effective.hourlyYield || 0,
            actualAverage,
            standardAverage,
            totalAmount,
            totalHours: Math.round(standardHours * 10) / 10,
            actualHours: Math.round(actualHours * 10) / 10,
            effectiveHours: Math.round((effective.effectiveMinutes / 60) * 10) / 10,
            effectiveAmount: effective.coveredAmount,
            effectiveCoverage: Math.round(effective.coverageRate * 100),
            timeBasisLabel,
            actualAmount,
            actualCoverage: effective.totalCount ? Math.round(effective.actualCount / effective.totalCount * 100) : 0,
            totalCount: effective.totalCount,
            actualCount: effective.actualCount,
            estimatedCount: effective.standardCount,
            missingCount: effective.missingCount,
            missingStandardRows,
            highEfficiency: items.filter(item => item.level === '高效').length,
            serviceCount: items.length,
            topService: items[0] || null
          };
        },

        // Helper to match service duration
        getServiceMinutes(name) {
          return MomoCore.resolveConfiguredServiceDuration(name, this.serviceDictionary);
        },

        // Helper to match service price
        getServicePrice(name) {
          return MomoCore.resolveServiceMetric(name, this.priceDictionary, { allowZero: true })
            ?? this.calendarPriceDefaults().find(s => MomoCore.normalizeServiceName(s.name) === MomoCore.normalizeServiceName(name))?.price ?? null;
        },
        calendarPriceDefaults() {
          return defaultServicesConfig.filter(s => ['頭皮初淨調理+剪髮', '頭皮初淨調理+剪髮「優惠活動」', '特殊染', '特殊色、漂髮、挑染、設計染'].includes(s.name));
        },

        buildCalendarSyncPricingPayload() {
          const serviceConfigs = (Array.isArray(this.servicesConfig) ? this.servicesConfig : [])
            .map(service => ({
              name: String(service?.name || '').trim(),
              price: Number(service?.price) || 0,
              duration: Number(service?.duration) || 0
            }))
            .filter(service => service.name && service.price > 0);
          const configured = new Set(this.servicesConfig.map(s => MomoCore.normalizeServiceName(s.name)));
          serviceConfigs.push(...this.calendarPriceDefaults().filter(s => !configured.has(MomoCore.normalizeServiceName(s.name))));
          return {
            calendarSourceGuard: 1,
            serviceConfigs,
            serviceConfigUpdatedAt: localStorage.getItem('momo_servicesConfigUpdatedAt') || null
          };
        },
        buildCrmCustomerDetails(cust) {
          const accountEntries = [];
          this.prepaidLedger.forEach((entry, index) => {
            if (this.resolveMergedCustomerId(entry.customerId) === cust.profileId) accountEntries.push({ entry, index });
          });
          accountEntries.sort((a, b) => String(a.entry.date).localeCompare(String(b.entry.date))
            || String(a.entry.createdAt).localeCompare(String(b.entry.createdAt)) || a.index - b.index);
          const prepaidTimeline = [];
          let balance = 0;
          accountEntries.forEach(({ entry }, index) => {
            const signedAmount = Number(entry.signedAmount) || 0;
            balance += signedAmount;
            if (index < accountEntries.length - 6) return;
            prepaidTimeline.push({
              id: entry.id, date: entry.date, signedAmount, amount: Math.abs(signedAmount),
              type: signedAmount >= 0 ? 'in' : 'out', bucket: entry.bucket,
              note: entry.note || entry.serviceName || (entry.bucket === 'topup' ? '儲值進帳' : '儲值扣款'),
              balanceAfter: balance
            });
          });
          prepaidTimeline.reverse();
          const servicePreferenceRows = Object.keys(cust.serviceMap).map(serviceName => {
            const count = cust.serviceMap[serviceName] || 0;
            const totalAmount = cust.serviceAmountMap[serviceName] || 0;
            const minutes = cust.serviceEffectiveMinutesMap[serviceName] || 0;
            const timedAmount = cust.serviceTimedAmountMap[serviceName] || 0;
            const actualCount = cust.serviceActualCountMap[serviceName] || 0;
            const standardCount = cust.serviceStandardCountMap[serviceName] || 0;
            return {
              serviceName, count, totalAmount, avgAmount: count ? Math.round(totalAmount / count) : 0, minutes,
              timeLabel: minutes ? this.formatMinutesCompact(minutes) : '未設定',
              basisLabel: actualCount && standardCount ? '混合' : actualCount ? '實際' : standardCount ? '標準' : '無工時',
              yieldPerHour: minutes ? Math.round(timedAmount / (minutes / 60)) : 0
            };
          }).sort((a, b) => b.count - a.count || b.totalAmount - a.totalAmount).slice(0, 4);
          return {
            orderTimeline: cust.recentOrders.map(order => ({
              ...order,
              yieldPerHour: order.basisMinutes ? Math.round(order.amount / (order.basisMinutes / 60)) : 0,
              timeLabel: order.basisMinutes
                ? `${order.actualMinutes ? '實際' : '標準'} ${this.formatMinutesCompact(order.basisMinutes)}`
                : '工時未設定'
            })),
            prepaidTimeline,
            formulaTimeline: this.buildCustomerFormulaTimeline({ id: cust.profileId, lastDate: cust.lastDate },
              this.crmFormulas[cust.profileId] || {}, cust.recentOrders),
            servicePreferenceRows
          };
        },
        buildCustomerFormulaTimeline(cust = {}, formula = {}, recentOrders = []) {
          const items = [];
          const summary = this.compactFormulaSummary(formula, this.crmNotes[cust.id]);
          if (summary && summary !== '尚未建立配方') {
            items.push({
              id: `${cust.id || 'customer'}-formula-current`,
              date: formula.updatedAt || cust.lastDate || '',
              title: '目前配方',
              detail: summary,
              type: 'formula'
            });
          }
          (recentOrders || [])
            .filter(order => /染|漂|燙|護|頭皮|縮毛|離子/.test(order.serviceName || ''))
            .slice(0, 3)
            .forEach(order => {
              items.push({
                id: `${order.id || order.date}-formula-order`,
                date: order.date,
                title: order.serviceName || '相關服務',
                detail: `${order.paymentMethod || '未填付款'} · NT$ ${this.formatNumber(order.amount)}`,
                type: 'order'
              });
            });
          return items.slice(0, 4);
        },

        // E: 取得日期所在週的週一（YYYY-MM-DD）
        getWeekStart(dateStr) {
          const d = new Date(dateStr + 'T00:00:00');
          const day = d.getDay();
          const diff = day === 0 ? -6 : 1 - day; // 對齊週一
          d.setDate(d.getDate() + diff);
          return d.toLocaleDateString('sv-SE');
        },
        // E: 取得週標籤，如「6/9 ～ 6/15」
        getWeekLabel(weekKey) {
          const mon = new Date(weekKey + 'T00:00:00');
          const sun = new Date(mon);
          sun.setDate(mon.getDate() + 6);
          return `${mon.getMonth()+1}/${mon.getDate()} ～ ${sun.getMonth()+1}/${sun.getDate()}`;
        },

        // 日業績熱度改以左側色條呈現，保留強弱但不干擾帳本閱讀。
        getDayHeatStyle(dayTotal) {
          const ratio = this.maxDayTotal > 0 ? Math.max(0, dayTotal) / this.maxDayTotal : 0;
          return {
            '--orders-day-strength': (0.4 + ratio * 0.6).toFixed(2)
          };
        },
        // 取得訂單的類別顯示資訊。
        getCategoryInfo(order) {
          const cat = order.category || this.classifyCategory(order.serviceName);
          const map = {
            '剪髮': { key: 'cut', label: '剪髮' },
            '燙髮': { key: 'perm', label: '燙髮' },
            '染髮': { key: 'color', label: '染髮' },
            '洗護其他': { key: 'care', label: '洗護' },
            '更正': { key: 'correction', label: '更正' }
          };
          return map[cat] || map['洗護其他'];
        },

        // 付款標籤只負責顯示，原始付款方式仍保留給對帳與計價邏輯使用。
        getPaymentInfo(method) {
          const map = {
            '現金': { key: 'cash', label: '現金' },
            '轉帳': { key: 'transfer', label: '轉帳' },
            '儲值扣款': { key: 'prepaid', label: '儲值扣款' },
            '現金＋儲值扣款': { key: 'mixed', label: '混合付款' },
            '儲值進帳': { key: 'topup', label: '儲值進帳' }
          };
          return map[method] || { key: 'other', label: method || '未分類' };
        },

        // 支出分類的圖示、色系與報表色彩共用同一份對照。
        getExpenseCategoryInfo(category) {
          const map = {
            '材料費': { key: 'materials', label: '材料費', chartColor: '#00C7BE' },
            '房租': { key: 'rent', label: '房租', chartColor: '#5856D6' },
            '水電費': { key: 'utilities', label: '水電費', chartColor: '#FF9F0A' },
            '行銷費': { key: 'marketing', label: '行銷費', chartColor: '#FF2D55' },
            '薪資': { key: 'salary', label: '薪資', chartColor: '#34C759' },
            '其他': { key: 'other', label: '其他', chartColor: '#8E8E93' }
          };
          return map[category] || { ...map['其他'], label: category || '其他' };
        },

        // 服務名稱分類（同步資料有 category 欄位，手動新增的用此方法補充）
        classifyCategory(serviceName) {
          if (!serviceName) return '洗護其他';
          if (/更正單/.test(serviceName)) return '更正';
          if (/燙/.test(serviceName)) return '燙髮';
          if (/染|特殊色/.test(serviceName)) return '染髮';
          if (/剪/.test(serviceName)) return '剪髮';
          return '洗護其他';
        },

        // 判斷是否為封鎖時段（不約、卡 等行事曆佔位符）
        isBlockedSlot(name) {
          if (!name || !name.trim()) return true;
          return /^(?:不約|卡)(?:$|[\s｜|：:\-—_/])/.test(String(name).trim());
        },

        // 自訂確認對話框（取代瀏覽器原生 confirm()）
        showConfirm(message, onConfirm, options = {}) {
          this.confirmModal.message = message;
          this.confirmModal.moneyRows=options.moneyRows || null;
          this.confirmModal.onConfirm = onConfirm;
          this.confirmModal.title = options.title || '確認操作';
          this.confirmModal.subtitle = options.subtitle || '請確認內容後再繼續';
          this.confirmModal.tone = ['danger', 'warning', 'info'].includes(options.tone) ? options.tone : 'warning';
          this.confirmModal.confirmLabel = options.confirmLabel || '確認';
          this.confirmModal.cancelLabel = options.cancelLabel || '取消';
          this.confirmModal.loadingLabel = options.loadingLabel || '處理中…';
          this.confirmModal.error = '';
          this.confirmModal.busy = false;
          this.confirmModal.show = true;
        },
        closeConfirm(force = false) {
          if (this.confirmModal.busy && !force) return;
          this.confirmModal.show = false;
          this.confirmModal.busy = false;
          this.confirmModal.onConfirm = null;
        },
        async doConfirm() {
          if (!this.confirmModal.onConfirm || this.confirmModal.busy) return;
          const onConfirm = this.confirmModal.onConfirm;
          this.confirmModal.busy = true;
          try {
            await Promise.resolve(onConfirm());
            this.closeConfirm(true);
          } catch (error) {
            console.error('Confirmed action failed:', error);
            this.confirmModal.busy = false;
            this.confirmModal.error = error?.message || '請稍後再試';
            this.showToast(`操作失敗：${error?.message || '請稍後再試'}`, 'error', 7000);
          }
        },

        // Toast Messages
        showToast(message, type = 'success', duration = 3000) {
          if(this.toast.show && this.toast.message===message && this.toast.type===type && type==='success')return;
          if(duration===3000 && type==='success')duration=1900;
          if(type==='error')duration=Math.max(5500,duration);
          const normalizedType = ['success', 'error', 'warning', 'info', 'loading'].includes(type) ? type : 'info';
          this.toast.message = message;
          this.toast.type = normalizedType;
          this.toast.show = true;
          if (this._toastTimer) clearTimeout(this._toastTimer);
          this._toastTimer = setTimeout(() => {
            this.toast.show = false;
          }, duration);
        },
        closeToast() {
          if (this._toastTimer) clearTimeout(this._toastTimer);
          this._toastTimer = null;
          this.toast.show = false;
        },
        formatBackupTime(value, fallbackDate = '') {
          const raw = String(value || fallbackDate || '');
          if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw + '（未記錄時間）';
          const date = new Date(raw);
          if (!Number.isFinite(date.getTime())) return fallbackDate ? fallbackDate + '（未記錄時間）' : '—';
          return date.toLocaleString('sv-SE', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit',
            day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
        },
        formatDateTime(value) {
          if (!value) return '—';
          const date = new Date(value);
          if (Number.isNaN(date.getTime())) return '—';
          return date.toLocaleString('zh-TW', {
            month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
          });
        },
        setCalendarSyncError(error, status = 0, detail = '', options = {}) {
          const isTimeout = error?.name === 'AbortError';
          const isOffline = !navigator.onLine;
          let title = '行事曆同步失敗';
          let message = detail || error?.message || '伺服器暫時無法回應';
          if (error?.code === 'CALENDAR_LOCAL_STORAGE') {
            title = '行事曆已讀取，但本機未存入';
          } else if (isOffline) {
            title = '目前沒有網路連線';
            message = '恢復網路後按「重新同步」，本機資料仍會保留。';
          } else if (isTimeout) {
            title = '伺服器回應逾時';
            message = options.willRetry
              ? 'Render 可能正在喚醒；已保留本機資料，稍後會自動重試一次。'
              : 'Render 可能正在喚醒；本機資料仍可使用，請稍後重新同步。';
          } else if (status === 401) {
            title = '登入已過期';
            message = '請重新登入 Supabase，再按「重新同步」。';
            this.showAuthSheet = true;
          } else if (status === 503 && String(detail).startsWith('私人行事曆')) {
            title = '行事曆授權需要處理';
            message = detail;
          } else if (status >= 500) {
            title = '雲端伺服器暫時異常';
            message = 'Google Calendar 或 Render 暫時無法回應，請稍後重新同步。';
          }
          if (options.willRetry && !isTimeout && status !== 401) {
            message = '已保留本機資料，系統會在稍後自動重試一次。';
          }
          this.syncError = { title, message: String(message).slice(0, 240), status, period: options.period, retrying: Boolean(options.willRetry), at: new Date().toISOString() };
          try { localStorage.setItem('momo_sync_error', JSON.stringify(this.syncError)); } catch (_) {}
          const logFailure = options.willRetry ? this.recordRuntimeDiagnostic : this.recordRuntimeAnomaly;
          logFailure.call(this, 'sync', options.willRetry ? 'info' : 'error', `${title}：${message}`, {
            syncTarget: 'google_calendar',
            error: String(error?.message || error || message).slice(0, 500),
            errorName: error?.name || null,
            status,
            willRetry: Boolean(options.willRetry),
            cause: 'calendar_sync',
            causeLabel: 'Google Calendar 同步',
            dedupeKey: `calendar:${status || error?.name || 'unknown'}:${title}`
          }, 60000);
          if (!options.silent && !options.willRetry) this.showToast(`${options.period ? options.period+' ' : ''}${title}：${message}`, 'error', 8000);
        },
        clearCalendarSyncError() {
          this.syncError = null;
          try { localStorage.removeItem('momo_sync_error'); } catch (_) {}
        },
        retryCalendarSync() {
          if (this.syncing) return this._calendarSyncPromise || false;
          this.cancelCalendarSyncRetry();
          return this.syncFromApi({period:this.syncError?.period});
        },
        cancelCalendarSyncRetry() {
          if (this.calendarSyncRetryTimer) clearTimeout(this.calendarSyncRetryTimer);
          this.calendarSyncRetryTimer = null;
          this.calendarSyncRetryAt = null;
        },
        scheduleCalendarSyncRetry(options = {}, delayMs = 20000, reason = '遠端暫時無法回應') {
          if (this.storageRecoveryBlocked || this.calendarSyncRetryTimer || !navigator.onLine) return false;
          const delay = Math.max(1000, Number(delayMs) || 20000);
          this.calendarSyncRetryAt = new Date(Date.now() + delay).toISOString();
          this.calendarAutoSyncStatus = 'waiting';
          this.calendarAutoSyncMessage = '伺服器啟動中，先使用本機資料，稍後自動重試';
          this.recordRuntimeDiagnostic('sync', 'warning', '已切回本機資料，排定一次自動重試', {
            reason,
            retryAt: this.calendarSyncRetryAt,
            retryAttempt: Number(options.retryAttempt) || 0
          });
          this.calendarSyncRetryTimer = setTimeout(() => {
            this.calendarSyncRetryTimer = null;
            this.calendarSyncRetryAt = null;
            if (!navigator.onLine) {
              this.calendarSyncFallbackActive = true;
              this.calendarAutoSyncStatus = 'error';
              this.calendarAutoSyncMessage = '離線中，繼續使用本機資料';
              return;
            }
            this.recordRuntimeDiagnostic('sync', 'info', '開始自動重試行事曆同步');
            this.syncFromApi({
              ...options,
              automatic: true,
              silent: true,
              retryAttempt: (Number(options.retryAttempt) || 0) + 1
            });
          }, delay);
          return true;
        },
        activateCalendarSyncFallback(options = {}) {
          if (!this.syncing || this.calendarSyncFallbackActive) return;
          this.calendarSyncFallbackActive = true;
          this.calendarAutoSyncMessage = '伺服器啟動中，先顯示本機資料';
          this.recordRuntimeDiagnostic('sync', 'warning', '遠端回應較慢，畫面繼續使用本機資料', {
            source: options.automatic ? 'auto' : 'manual'
          });
        },
        handleCalendarSyncFailure(error, options = {}, status = 0, detail = '') {
          const needsAuthorization = status === 503 && String(detail).startsWith('私人行事曆');
          const retryable = !needsAuthorization && error?.code !== 'CALENDAR_LOCAL_STORAGE' && MomoCore.shouldRetryCalendarSync({
            online: navigator.onLine,
            errorName: error?.name,
            status,
            retryAttempt: options.retryAttempt
          });
          this.setCalendarSyncError(error, status, detail, { period:options.period, silent: Boolean(options.silent), willRetry: retryable });
          this.markCalendarSyncFailure(error, options);
          this.calendarSyncFallbackActive = retryable || !navigator.onLine;
          if (retryable) this.scheduleCalendarSyncRetry(options, 20000, error?.message || `HTTP ${status || 0}`);
          return false;
        },
        calendarAutoSyncStorageKey() {
          return 'momo_calendar_auto_sync_state';
        },
        calendarAutoSyncPeriod() {
          return `${this.selectedYear}-${this.selectedMonth}`;
        },
        persistCalendarAutoSyncState(patch = {}) {
          const next = {
            ...(this.calendarAutoSyncState || {}),
            ...patch,
            updatedAt: new Date().toISOString()
          };
          this.calendarAutoSyncState = next;
          try { localStorage.setItem(this.calendarAutoSyncStorageKey(), JSON.stringify(next)); } catch (_) {}
        },
        calendarAutoSyncDecision() {
          const now = Date.now();
          const state = this.calendarAutoSyncState || {};
          const period = this.calendarAutoSyncPeriod();
          const today = new Date().toLocaleDateString('sv-SE');
          const lastSuccessAt = Date.parse(state.lastSuccessAt || '');
          const lastAttemptAt = Date.parse(state.lastAttemptAt || '');
          const minSuccessInterval = 3 * 60 * 60 * 1000;
          const minRetryInterval = 30 * 60 * 1000;

          if (this.storageRecoveryBlocked || this.cloudRestorePending || this.deviceRecoveryBusy) return { run: false, reason: 'storage_recovery_blocked' };
          if (!this.online || !navigator.onLine) return { run: false, reason: 'offline' };
          if (document.hidden) return { run: false, reason: 'hidden' };
          if (this.syncing) return { run: false, reason: 'syncing' };
          if (this.annualNavigation || this.selectedMonth === 'All') return { run: false, reason: 'annual' };
          if (this.authConfig.required && !this.authSession?.access_token) return { run: false, reason: 'auth' };
          if (this.calendarSyncConfigured === false) return { run: false, reason: 'calendar_not_configured' };
          if (this.cloudConflict) return { run: false, reason: 'conflict' };
          if (this.cloudReceiveReview && !this.canAppendCalendarWhileReviewing(this.authUser?.id)) return { run: false, reason: 'migration' };
          if (this.cloudMigrationNeeded) return { run: false, reason: 'migration' };
          if (state.period === period && state.lastAttemptResult === 'error' && lastAttemptAt && now - lastAttemptAt < minRetryInterval) return { run: false, reason: 'recent_error' };
          if (state.period !== period || state.lastAttemptResult !== 'success' || state.lastSuccessDate !== today) return { run: true, reason: 'new_day_or_period' };
          if (!lastSuccessAt || now - lastSuccessAt >= minSuccessInterval) return { run: true, reason: 'stale' };
          return { run: false, reason: 'fresh' };
        },
        scheduleInitialCalendarAutoSync(delayMs = 3000) {
          if (this.storageRecoveryBlocked) return;
          if (this.calendarAutoSyncTimer) clearTimeout(this.calendarAutoSyncTimer);
          if (this.calendarAutoSyncStatus === 'syncing' || this.syncing) return;
          this.calendarAutoSyncTimer = setTimeout(() => {
            this.calendarAutoSyncTimer = null;
            this.runInitialCalendarAutoSync();
          }, delayMs);
        },
        async runInitialCalendarAutoSync() {
          const decision = this.calendarAutoSyncDecision();
          if (!decision.run) {
            if (decision.reason === 'offline') this.calendarAutoSyncMessage = '離線中，暫停自動同步';
            if (decision.reason === 'recent_error') this.calendarAutoSyncMessage = '自動同步暫停，可手動同步';
            if (decision.reason === 'calendar_not_configured') this.calendarAutoSyncMessage = '行事曆尚未設定，暫停自動同步';
            return false;
          }
          this.calendarAutoSyncStatus = 'syncing';
          this.calendarAutoSyncMessage = '背景同步行事曆…';
          return this.syncFromApi({ automatic: true, silent: true });
        },
        normalizeCalendarSyncOptions(options = {}) {
          if (options && options.type && options.target) return {};
          return options || {};
        },
        markCalendarSyncAttempt(options = {}) {
          if (this.headerSyncFeedbackTimer) clearTimeout(this.headerSyncFeedbackTimer);
          this.headerSyncFeedback = 'idle';
          this.persistCalendarAutoSyncState({
            period: options.period,
            lastAttemptAt: new Date().toISOString(),
            lastAttemptResult: 'pending',
            source: options.automatic ? 'auto' : 'manual'
          });
        },
        markCalendarSyncSuccess(options = {}) {
          const syncedAt = new Date();
          this.persistCalendarAutoSyncState({
            period: options.period,
            lastSuccessAt: syncedAt.toISOString(),
            lastSuccessDate: syncedAt.toLocaleDateString('sv-SE'),
            lastAttemptAt: syncedAt.toISOString(),
            lastAttemptResult: 'success',
            cloudAppendOnly: Boolean(options.cloudAppendOnly),
            ...(options.saved ? {lastSavedAt:syncedAt.toISOString()} : {}),
            source: options.automatic ? 'auto' : 'manual'
          });
          this.calendarAutoSyncStatus = 'synced';
          this.calendarAutoSyncMessage = this.calendarResultMessage(options.saved);
          if (!options.silent) this.showToast(this.calendarAutoSyncMessage, options.saved ? 'success' : 'info', 6500);
          this.calendarSyncFallbackActive = false;
          this.cancelCalendarSyncRetry();
          this.recordRuntimeDiagnostic('sync', 'ok', options.retryAttempt
            ? '行事曆自動重試成功'
            : '行事曆同步完成', {
            source: options.automatic ? 'auto' : 'manual',
            retryAttempt: Number(options.retryAttempt) || 0
          });
          if (this.headerSyncFeedbackTimer) clearTimeout(this.headerSyncFeedbackTimer);
          this.headerSyncFeedback = options.saved ? 'success' : 'read';
          this.headerSyncFeedbackTimer = setTimeout(() => {
            this.headerSyncFeedback = 'idle';
            this.headerSyncFeedbackTimer = null;
          }, 1800);
        },
        markCalendarSyncFailure(error, options = {}) {
          if (this.headerSyncFeedbackTimer) clearTimeout(this.headerSyncFeedbackTimer);
          this.headerSyncFeedback = 'idle';
          this.headerSyncFeedbackTimer = null;
          this.persistCalendarAutoSyncState({
            period: options.period,
            lastAttemptAt: new Date().toISOString(),
            lastAttemptResult: 'error',
            lastErrorAt: new Date().toISOString(),
            lastErrorMessage: String(error?.message || '同步失敗').slice(0, 160),
            source: options.automatic ? 'auto' : 'manual'
          });
          this.calendarAutoSyncStatus = 'error';
          this.calendarAutoSyncMessage = options.automatic ? '自動同步失敗，可手動同步' : '同步失敗，可重新同步';
        },

        // Supabase Authentication
        async fetchWithTimeout(url, options = {}, timeoutMs = 3000) {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
          try {
            const response = await fetch(url, { ...options, signal: controller.signal });
            const body = await response.text();
            return { ok: response.ok, status: response.status, headers: response.headers,
              text: async () => body, json: async () => JSON.parse(body) };
          } finally {
            clearTimeout(timeoutId);
          }
        },
        async loadLoginConfig() {
          const productionApi = 'https://mo2-z7d1.onrender.com';
          const candidates = window.location.origin === productionApi
            ? [productionApi] : ['http://127.0.0.1:8000', productionApi];
          let config = null;
          for (const baseUrl of candidates) {
            try {
              const response = await this.fetchWithTimeout(`${baseUrl}/api/config`, { cache: 'no-store' }, baseUrl.includes('127.0.0.1') ? 1200 : 25000);
              if (!response.ok) continue;
              config = await response.json();
              this.apiBaseUrl = baseUrl;
              break;
            } catch (error) {
              // 嘗試下一個後端；未部署設定時維持本機模式。
            }
          }

          if (!config) return false;

          this.authConfig = {
            configured: Boolean(config.auth_configured),
            required: Boolean(config.auth_required),
            supabaseUrl: config.supabase_url || '',
            publishableKey: config.supabase_publishable_key || ''
          };
          this.calendarSyncConfigured = config.calendar_configured !== false;
          this.recordRuntimeDiagnostic('startup', 'ok', '後端連線完成', {
            apiBaseUrl: this.apiBaseUrl,
            calendarConfigured: this.calendarSyncConfigured
          });
          return true;
        },
        async initAuth() {
          if (this.storageRecoveryBlocked) {
            this.authLoading = false;
            return false;
          }
          this.authLoading = true;
          if (!(await this.loadLoginConfig())) {
            this.authLoading = false;
            this.authError = '登入服務暫時未回應，稍後按「登入」可重新連線。';
            this.recordRuntimeDiagnostic('startup', 'warning', '後端尚未回應，已先使用本機資料');
            return;
          }

          if (!this.authConfig.configured) {
            this.authLoading = false;
            if (this.authConfig.required) {
              this.authError = 'Render 尚未設定 Supabase URL 與 Publishable Key';
              this.showAuthSheet = true;
            }
            return;
          }

          if (this.authSession?.access_token) {
            try {
              if (await this.restoreSupabaseSession()) {
                await this.initializeCloudData(null, { allowVerifiedStartup: true });
                return;
              }
            } catch (error) {
              this.authError = '登入驗證未完成，請關閉其他摸摸頭分頁後再試。';
              this.recordRuntimeDiagnostic('startup', 'warning', '無法完成登入驗證');
            } finally {
              this.authLoading = false;
            }
          }
          this.authLoading = false;
          this.showAuthSheet = this.authConfig.required;
        },
        supabaseHeaders(accessToken = null) {
          const headers = {
            apikey: this.authConfig.publishableKey,
            'Content-Type': 'application/json'
          };
          if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
          return headers;
        },
        persistAuthSession(session) {
          this.authSession = {
            access_token: session.access_token,
            refresh_token: session.refresh_token,
            expires_at: session.expires_at || Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600)
          };
          localStorage.setItem('momo_auth_session', JSON.stringify(this.authSession));
          this.authUser = session.user || this.authUser;
        },
        async restoreSupabaseSession() {
          const expiresSoon = Number(this.authSession?.expires_at || 0) <= Math.floor(Date.now() / 1000) + 60;
          if (expiresSoon && this.authSession?.refresh_token) return this.refreshSupabaseSession();
          try {
            const response = await this.fetchWithTimeout(
              `${this.authConfig.supabaseUrl}/auth/v1/user`,
              { headers: this.supabaseHeaders(this.authSession.access_token) },
              8000
            );
            if (response.ok) {
              this.authUser = await response.json();
              return true;
            }
          } catch (error) {
            this.authError = '目前無法驗證登入狀態';
          }
          return this.authSession?.refresh_token ? this.refreshSupabaseSession() : false;
        },
        async refreshSupabaseSession() {
          if (!this.authSession?.refresh_token) return false;
          if (this._renewingSession) return this._renewingSession;
          const token = this.authSession.refresh_token;
          const renew = () => this.renewStoredSession(token);
          const lockWait = new AbortController();
          const timer = setTimeout(() => lockWait.abort(), 10000);
          this._renewingSession = navigator.locks?.request
            ? navigator.locks.request('momo-renew-session', { signal: lockWait.signal }, renew) : renew();
          try { return await this._renewingSession; }
          finally { clearTimeout(timer); this._renewingSession = null; }
        },
        async renewStoredSession(token) {
          const current = () => this.authSession?.refresh_token === token &&
            safeParse(localStorage.getItem('momo_auth_session'), null)?.refresh_token === token;
          if (!current()) {
            const stored = safeParse(localStorage.getItem('momo_auth_session'), null);
            const sid = jwt => {
              try { return JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).session_id; }
              catch (_) { return null; }
            };
            const same = sid(this.authSession?.access_token);
            if (this.authSession?.refresh_token === token && stored?.refresh_token && same && same === sid(stored.access_token)) {
              // A session ID is only a hint. Verify the rotated access token with Auth.
              try {
                const check = await this.fetchWithTimeout(`${this.authConfig.supabaseUrl}/auth/v1/user`,
                  { headers: this.supabaseHeaders(stored.access_token) }, 8000);
                if (check.ok) {
                  const user = await check.json();
                  if (user.id && (!this.authUser || user.id === this.authUser.id) &&
                      this.authSession?.refresh_token === token &&
                      safeParse(localStorage.getItem('momo_auth_session'), null)?.refresh_token === stored.refresh_token) {
                    this.authSession = stored;
                    this.authUser = user;
                    return true;
                  }
                }
              } catch (_) { /* Keep both sessions untouched on connectivity failure. */ }
            }
            this.authError = '其他分頁已更新登入狀態，請重新整理本頁';
            return false;
          }
          try {
            const response = await this.fetchWithTimeout(
              `${this.authConfig.supabaseUrl}/auth/v1/token?grant_type=refresh_token`,
              {
                method: 'POST',
                headers: this.supabaseHeaders(),
                body: JSON.stringify({ refresh_token: token })
              },
              10000
            );
            const session = await response.json();
            if (!current()) return false;
            if (!response.ok) {
              if (['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found', 'session_expired'].includes(session.error_code || session.code)) {
                localStorage.removeItem('momo_auth_session');
                this.authSession = null;
                this.authUser = null;
              }
              return false;
            }
            if (!session.access_token || !session.refresh_token) return false;
            this.persistAuthSession(session);
            return true;
          } catch (error) {
            this.authError = '登入服務暫時無法連線，原登入資料已保留';
            return false;
          }
        },
        async signInWithSupabase() {
          if (this.authLoading) return;
          this.authLoading = true;
          this.authError = '';
          try {
            if (!this.authConfig.configured && !(await this.loadLoginConfig())) {
              this.authError = '登入服務暫時未回應，請稍後再按一次「登入」。';
              return;
            }
            if (!this.authConfig.configured) {
              this.authError = '雲端登入尚未設定，請到正式站重試。';
              return;
            }
            const response = await this.fetchWithTimeout(
              `${this.authConfig.supabaseUrl}/auth/v1/token?grant_type=password`,
              {
                method: 'POST',
                headers: this.supabaseHeaders(),
                body: JSON.stringify({ email: this.authForm.email, password: this.authForm.password })
              },
              12000
            );
            const result = await response.json();
            if (!response.ok) throw new Error(result.error_description || result.msg || 'Email 或密碼錯誤');
            this.persistAuthSession(result);
            this.authForm.password = '';
            this.showAuthSheet = false;
            await this.initializeCloudData(null, { seedStartupProof: true });
            this.scheduleRowDeletionSync();
            this.scheduleInitialCalendarAutoSync();
            this.showToast(this.cloudReceiveReview ? '登入成功；本機與雲端均已保留，可在安全頁查看雲端資料'
              : this.cloudMigrationNeeded ? '登入成功；雲端尚無資料' : '雲端登入成功');
          } catch (error) {
            this.authError = ['AbortError', 'TypeError', 'SyntaxError'].includes(error?.name)
              ? '登入服務暫時無法連線，請確認網路後再試。'
              : error.message || '登入失敗，請稍後再試';
            this.authForm.password = '';
          } finally {
            this.authLoading = false;
          }
        },
        async signOutSupabase() {
          const token = this.authSession?.access_token;
          if (token && this.authConfig.configured) {
            try {
              await this.fetchWithTimeout(
                `${this.authConfig.supabaseUrl}/auth/v1/logout`,
                { method: 'POST', headers: this.supabaseHeaders(token) },
                5000
              );
            } catch (error) {
              // 即使遠端登出失敗，也清除本機 session。
            }
          }
          localStorage.removeItem('momo_auth_session');
          if (this.cloudSyncTimer) clearTimeout(this.cloudSyncTimer);
          if (this.cloudVersionPollTimer) clearInterval(this.cloudVersionPollTimer);
          if (this.cloudBackupTimer) clearTimeout(this.cloudBackupTimer);
          this.cloudBackupTimer = null;
          this.cloudBackupWork = null;
          this.backupStatus = 'idle';
          this.authSession = null;
          this.authUser = null;
          this.cloudReady = false;
          this.cloudMigrationNeeded = false;
          this.cloudReceiveReview = null;
          this.cloudStatus = 'idle';
          this.cloudPullFailures = 0;
          this.cloudPullIssue = '';
          this.cloudMessage = '尚未連接雲端資料';
          this.cloudBaseline = markRaw({});
          this.cloudMarkerCheckpoint = null;
          this.cloudMarkerProbeLater = null;
          this.cloudConflict = null;
          this.cloudBackups = [];
          this.cloudBackupsNextId = null;
          this.cloudBackupStatus = 'idle';
          this.cloudBackupError = '';
          this.backupWaitUntil = null;
          this.cloudBackupsLoadedAt = null;
          this.cloudBackupRestoringId = null;
          this.lastCloudBackupAt = null;
          localStorage.removeItem('momo_cloud_backups');
          localStorage.removeItem('momo_cloud_backups_loaded_at');
          localStorage.removeItem('momo_last_cloud_backup_at');
          this.showAuthSheet = this.authConfig.required;
          this.showToast('已登出雲端帳號');
        },
        authHeaders() {
          return this.authSession?.access_token
            ? { Authorization: `Bearer ${this.authSession.access_token}` }
            : {};
        },

        // Supabase business data persistence (LocalStorage remains the offline fallback)
        cloudMigrationKey() {
          return this.authUser?.id ? `momo_cloud_migrated_${this.authUser.id}` : 'momo_cloud_migrated';
        },
        cloudSnapshotHasData(snapshot) {
          return Object.values(snapshot).some(rows => Array.isArray(rows) && rows.length);
        },
        canReceiveExistingCloud(snapshot) {
          if (this.cloudPendingWrite) return false;
          return !this.findCloudReceiveConflict(snapshot);
        },
        comparableCloudRow(table, local, remote) {
          if (!remote || local.owner_id !== remote.owner_id) return false;
          const same = (a, b) => {
            if (a === b) return true;
            if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
              const keys = Object.keys(a);
              return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
            }
            return false;
          };
          return Object.keys(local).every(field => {
            if (['version', 'created_at', 'updated_at'].includes(field)) return true;
            if (field === 'customer_name_snapshot' && table === 'orders' && local.customer_id && local.customer_id === remote.customer_id) return true;
            if (field === 'external_order_id' && table === 'orders' && local.source !== 'google_calendar'
                && (local[field] === local.id || !local[field]) && (remote[field] === remote.id || !remote[field])) return true;
            const a = local[field], b = remote[field];
            if (['archived_at', 'calendar_start_at', 'calendar_end_at', 'completed_at'].includes(field) && a && b)
              return Date.parse(a) === Date.parse(b) || a === b;
            return same(a, b);
          });
        },
        findCloudReceiveConflict(snapshot, allowKnownCloudUpdates = false, verifiedBaseline = null) {
          if (!this.hasMeaningfulLocalData() && !localStorage.getItem('momo_servicesConfigUpdatedAt')) return null;
          const local = this.buildCloudPayloads();
          // Missing IDs or filtered-out business rows are not proof of equality.
          const complete = local.orders.length === this.orders.length && local.expenses.length === this.expenses.length
            && local.customers.length === this.customers.length && local.inventory.length === this.inventory.length
            && local.prepaid_ledger.length === this.prepaidLedger.length
            && local.closeouts.length === Object.keys(this.closeoutRecords).length;
          if (!complete) return { operation: 'protected' };
          const knownProfiles = new Set(local.crm_profiles.map(row => row.customer_id));
          if (![...Object.keys(this.crmNotes), ...Object.keys(this.crmFormulas)].every(id => knownProfiles.has(id))) return { operation: 'protected' };
          const knownRows = allowKnownCloudUpdates ? { expenses: new Map(this.expenses.map(row => [row.id, row.version])),
            inventory: new Map(this.inventory.map(row => [row.id, row.version])) } : {};
          for (const [table, rows] of Object.entries(local)) {
            const remote = new Map((snapshot[table] || []).map(row => [this.cloudRowKey(table, row), row]));
            for (const row of rows) {
              const key = this.cloudRowKey(table, row);
              const other = remote.get(key);
              if (!other && table === 'crm_profiles' && !row.notes && !Object.keys(row.formula || {}).length) continue;
              if (this.comparableCloudRow(table, row, other)) continue;
              // This row is still exactly what this device last accepted. A change on another
              // row (or device) is not a competing local edit.
              const verified = verifiedBaseline?.[table]?.[key];
              if (verified?.localFingerprint === this.cloudFingerprint(row)) continue;
              const version = knownRows[table]?.get(key);
              if (!other && Number.isSafeInteger(version) && version > 0) {
                const prior = this.cloudBaseline?.[table]?.[key];
                if (!prior || (prior.localFingerprint || prior.fingerprint) === this.cloudFingerprint(row)) continue;
              }
              if (allowKnownCloudUpdates && other && table !== 'prepaid_ledger') continue;
              return this.makeVersionConflict(table, row, other || null, other ? 'review' : 'local_only').conflict;
            }
          }
          return null;
        },
        setCloudReceiveReview(snapshot, pending = null) {
          const recent = (rows, dateKey) => (rows || []).filter(row => row.sync_status !== 'cancelled')
            .sort((a, b) => String(b[dateKey]).localeCompare(String(a[dateKey]))
              || String(b.calendar_start_at || b.updated_at || '').localeCompare(String(a.calendar_start_at || a.updated_at || ''))
              || String(b.id).localeCompare(String(a.id)));
          const names = new Map((snapshot.customers || []).map(row => [row.id, row.name]));
          const allOrders = recent(snapshot.orders, 'order_date').map(row => ({
            id: row.id, date: String(row.order_date || ''), label: row.service_name, amount: row.amount,
            payment: row.payment_method,
            customer: names.get(row.customer_id) || row.customer_name_snapshot || ''
          }));
          this.cloudReceiveReview = {
            checkedAt: new Date().toISOString(),
            pendingChecked: Boolean(pending), pendingConflict: pending?.conflicts?.[0] || null,
            waitingForUpload: Boolean(pending?.waitingForUpload && !pending?.conflicts?.length),
            otherEditsPending: Boolean(pending?.uploaded),
            allOrders,
            orders: allOrders.slice(0, 16),
            expenses: recent(snapshot.expenses, 'expense_date').slice(0, 16).map(row => ({
              id: row.id, date: row.expense_date, label: row.category, amount: row.amount
            }))
          };
          this.cloudReady = false;
          this.cloudMigrationNeeded = false;
          this.cloudStatus = 'receive_review';
          this.cloudMessage = this.safetySyncLine || '本機和雲端都有不同資料，兩邊都沒有被覆蓋。';
        },
        async refreshCloudOrdersView() {
          const owner = this.authUser?.id;
          if (!owner || !this.cloudReceiveReview || this.cloudOrdersRefreshing) return false;
          this.cloudOrdersRefreshing = true;
          try {
            const snapshot = await this.fetchCloudSnapshot();
            if (this.authUser?.id !== owner || !this.cloudReceiveReview) return false;
            this.setCloudReceiveReview(snapshot);
            return true;
          } catch (_) {
            this.showToast('暫時無法讀取雲端資料，仍顯示上次讀取的版本。', 'error');
            return false;
          } finally {
            this.cloudOrdersRefreshing = false;
          }
        },
        hasMeaningfulLocalData() {
          return this.orders.length > 0
            || this.expenses.length > 0
            || this.inventory.length > 0
            || this.customers.length > 0
            || this.prepaidLedger.length > 0
            || Object.keys(this.crmNotes || {}).length > 0
            || Object.keys(this.crmFormulas || {}).length > 0
            || Object.keys(this.closeoutRecords || {}).length > 0;
        },
        async createPreCloudBackup() {
          if (!this.hasMeaningfulLocalData()) return;
          const owner = this.authUser?.id;
          const before = this.buildBusinessStorageEntries();
          const storage = before.map(([key]) => localStorage.getItem(key));
          const saved = await this.createLocalBackupSnapshot('pre_cloud_connect', { silent: true });
          if (!saved) throw new Error('無法保存連接雲端前的保護副本，未更動本機帳目');
          const after = this.buildBusinessStorageEntries();
          if (this.authUser?.id !== owner || this.storageRecoveryBlocked || this.cloudRestorePending
            || before.some(([key, value], index) => after[index]?.[1] !== value || localStorage.getItem(key) !== storage[index])) {
            throw new Error('備份期間本機或登入帳號已變更，未載入雲端覆蓋');
          }
        },
        async cloudRequest(table, { method = 'GET', query = '', body = null, prefer = '', range = '', timeout = 20000, cache } = {}) {
          if (!this.authConfig.configured || !this.authSession?.access_token) {
            throw new Error('尚未登入 Supabase');
          }
          let requestBody = body;
          const execute = () => {
            if (method !== 'GET' && table !== 'data_backups' && this.manualCloudMode && !this.canWriteManualBatch())
              throw new Error('本機修改已保留，請按「上傳」送出。');
            const headers = this.supabaseHeaders(this.authSession.access_token);
            if (prefer) headers.Prefer = prefer;
            if (range) headers.Range = range;
            return this.fetchWithTimeout(
              `${this.authConfig.supabaseUrl}/rest/v1/${table}${query ? `?${query}` : ''}`,
              {
                method,
                headers,
                cache,
                body: requestBody === null ? undefined : JSON.stringify(requestBody)
              },
              timeout
            );
          };

          let response = await execute();
          if (response.status === 401 && await this.refreshSupabaseSession()) response = await execute();
          if (!response.ok) {
            const detail = await response.text().catch(() => '');
            const missingTopupChannel = table === 'orders'
              && requestBody
              && /topup_channel/i.test(detail)
              && /(column|schema cache|could not find|PGRST204)/i.test(detail);
            const orderActualTimeColumns = ['actual_duration_minutes', 'calendar_duration_minutes', 'calendar_start_at', 'calendar_end_at'];
            const missingOrderActualTime = table === 'orders'
              && requestBody
              && orderActualTimeColumns.some(column => detail.includes(column))
              && /(column|schema cache|could not find|PGRST204)/i.test(detail);
            const orderCorrectionColumns = ['correction_slip', 'correction_for_order_id', 'correction_for_date', 'correction_reason'];
            const missingOrderCorrectionSlip = table === 'orders'
              && requestBody
              && orderCorrectionColumns.some(column => detail.includes(column))
              && /(column|schema cache|could not find|PGRST204)/i.test(detail);
            const expensePaymentColumns = ['payment_method'];
            const missingExpensePayment = table === 'expenses'
              && requestBody
              && expensePaymentColumns.some(column => detail.includes(column))
              && /(column|schema cache|could not find|PGRST204)/i.test(detail);
            const closeoutBreakdownColumns = ['cash', 'transfer', 'prepaid_out', 'prepaid_in', 'cash_prepaid_in', 'transfer_prepaid_in', 'net_profit', 'orders_count'];
            const closeoutCountColumns = ['service_orders_count', 'topup_count'];
            const closeoutCashFlowColumns = ['opening_cash', 'cash_expenses'];
            const missingCloseoutCashFlow = table === 'closeouts'
              && requestBody
              && closeoutCashFlowColumns.some(column => detail.includes(column))
              && /(column|schema cache|could not find|PGRST204)/i.test(detail);
            const missingCloseoutCounts = table === 'closeouts'
              && requestBody
              && closeoutCountColumns.some(column => detail.includes(column))
              && /(column|schema cache|could not find|PGRST204)/i.test(detail);
            const missingCloseoutBreakdown = table === 'closeouts'
              && requestBody
              && closeoutBreakdownColumns.some(column => detail.includes(column))
              && /(column|schema cache|could not find|PGRST204)/i.test(detail);
            if (missingTopupChannel) {
              this.cloudTopupChannelSupported = false;
              const stripTopupChannel = row => {
                const copy = { ...row };
                delete copy.topup_channel;
                return copy;
              };
              requestBody = Array.isArray(requestBody)
                ? requestBody.map(stripTopupChannel)
                : stripTopupChannel(requestBody);
              response = await execute();
              if (response.status === 401 && await this.refreshSupabaseSession()) response = await execute();
              if (response.ok) {
                if (response.status === 204) return null;
                const retryText = await response.text();
                return retryText ? JSON.parse(retryText) : null;
              }
            }
            if (missingOrderActualTime) {
              this.cloudActualTimeSupported = false;
              const stripOrderActualTime = row => {
                const copy = { ...row };
                orderActualTimeColumns.forEach(column => delete copy[column]);
                return copy;
              };
              requestBody = Array.isArray(requestBody)
                ? requestBody.map(stripOrderActualTime)
                : stripOrderActualTime(requestBody);
              response = await execute();
              if (response.status === 401 && await this.refreshSupabaseSession()) response = await execute();
              if (response.ok) {
                if (response.status === 204) return null;
                const retryText = await response.text();
                return retryText ? JSON.parse(retryText) : null;
              }
            }
            if (missingOrderCorrectionSlip) {
              this.cloudCorrectionSlipSupported = false;
              const stripOrderCorrectionSlip = row => {
                const copy = { ...row };
                orderCorrectionColumns.forEach(column => delete copy[column]);
                return copy;
              };
              requestBody = Array.isArray(requestBody)
                ? requestBody.map(stripOrderCorrectionSlip)
                : stripOrderCorrectionSlip(requestBody);
              response = await execute();
              if (response.status === 401 && await this.refreshSupabaseSession()) response = await execute();
              if (response.ok) {
                if (response.status === 204) return null;
                const retryText = await response.text();
                return retryText ? JSON.parse(retryText) : null;
              }
            }
            if (missingExpensePayment) {
              this.cloudExpensePaymentSupported = false;
              const stripExpensePayment = row => {
                const copy = { ...row };
                expensePaymentColumns.forEach(column => delete copy[column]);
                return copy;
              };
              requestBody = Array.isArray(requestBody)
                ? requestBody.map(stripExpensePayment)
                : stripExpensePayment(requestBody);
              response = await execute();
              if (response.status === 401 && await this.refreshSupabaseSession()) response = await execute();
              if (response.ok) {
                if (response.status === 204) return null;
                const retryText = await response.text();
                return retryText ? JSON.parse(retryText) : null;
              }
            }
            if (missingCloseoutCashFlow) {
              this.cloudCloseoutCashFlowSupported = false;
              const stripCloseoutCashFlow = row => {
                const copy = { ...row };
                closeoutCashFlowColumns.forEach(column => delete copy[column]);
                return copy;
              };
              requestBody = Array.isArray(requestBody)
                ? requestBody.map(stripCloseoutCashFlow)
                : stripCloseoutCashFlow(requestBody);
              response = await execute();
              if (response.status === 401 && await this.refreshSupabaseSession()) response = await execute();
              if (response.ok) {
                if (response.status === 204) return null;
                const retryText = await response.text();
                return retryText ? JSON.parse(retryText) : null;
              }
            }
            if (missingCloseoutCounts) {
              this.cloudCloseoutCountSupported = false;
              const stripCloseoutCounts = row => {
                const copy = { ...row };
                closeoutCountColumns.forEach(column => delete copy[column]);
                return copy;
              };
              requestBody = Array.isArray(requestBody)
                ? requestBody.map(stripCloseoutCounts)
                : stripCloseoutCounts(requestBody);
              response = await execute();
              if (response.status === 401 && await this.refreshSupabaseSession()) response = await execute();
              if (response.ok) {
                if (response.status === 204) return null;
                const retryText = await response.text();
                return retryText ? JSON.parse(retryText) : null;
              }
            }
            if (missingCloseoutBreakdown) {
              this.cloudCloseoutBreakdownSupported = false;
              const stripCloseoutBreakdown = row => {
                const copy = { ...row };
                closeoutBreakdownColumns.forEach(column => delete copy[column]);
                return copy;
              };
              requestBody = Array.isArray(requestBody)
                ? requestBody.map(stripCloseoutBreakdown)
                : stripCloseoutBreakdown(requestBody);
              response = await execute();
              if (response.status === 401 && await this.refreshSupabaseSession()) response = await execute();
              if (response.ok) {
                if (response.status === 204) return null;
                const retryText = await response.text();
                return retryText ? JSON.parse(retryText) : null;
              }
            }
            const error = new Error(`Supabase ${table} ${method} 失敗 (${response.status})${detail ? `：${detail.slice(0, 180)}` : ''}`);
            error.httpStatus = response.status;
            if (response.status === 400 || response.status === 409) error.code = safeParse(detail, {})?.code;
            throw error;
          }
          if (response.status === 204) return null;
          const text = await response.text();
          return text ? JSON.parse(text) : null;
        },
        async fetchCloudRows(table, query = 'select=*') {
          const rows = [];
          const pageSize = 1000;
          const keyFields = this.versionedTableConfigs()[table]?.keys || ['id'];
          const owner = this.authUser?.id;
          const seen = new Set();
          if (!owner) throw new Error('讀取雲端資料前請先登入');
          for (;;) {
            if (rows.length >= 100000) throw new Error(`雲端資料分頁超出安全上限：${table}`);
            // Use an explicit stable key and advance by the number actually returned.
            // Some API settings cap a page below the requested limit.
            const page = await this.cloudRequest(table, { query: [
              query, `owner_id=eq.${encodeURIComponent(owner)}`,
              `order=${keyFields.map(key => key + '.asc').join(',')}`, `limit=${pageSize}`, `offset=${rows.length}`
            ].join('&') });
            if (this.authUser?.id !== owner) throw new Error('讀取期間登入帳號已變更，請重新開啟');
            if (!Array.isArray(page)) throw new Error(`雲端未傳回完整資料：${table}`);
            if (!page.length) break;
            for (const row of page) {
              const values = keyFields.map(key => row?.[key]);
              const key = JSON.stringify(values);
              if (values.some(value => value === null || value === undefined || value === '') || seen.has(key))
                throw new Error(`雲端資料分頁重複或缺少識別碼，已停止載入：${table}`);
              seen.add(key);
              rows.push(row);
            }
          }
          return rows;
        },
        async fetchCloudSnapshot() {
          const tables = ['customers', 'orders', 'prepaid_ledger', 'expenses', 'inventory', 'crm_profiles', 'closeouts', 'service_configs'];
          const results = await Promise.all(tables.map(table => this.fetchCloudRows(table)));
          return Object.fromEntries(tables.map((table, index) => [table, results[index]]));
        },
        versionedTableConfigs() {
          return {
            customers: { keys: ['id'], conflict: 'id', label: '顧客資料' },
            orders: { keys: ['id'], conflict: 'id', label: '業績資料' },
            expenses: { keys: ['id'], conflict: 'id', label: '支出資料' },
            inventory: { keys: ['id'], conflict: 'id', label: '庫存資料' },
            crm_profiles: { keys: ['customer_id'], conflict: 'customer_id', label: 'CRM 配方與備註' },
            closeouts: { keys: ['closeout_date'], conflict: 'owner_id,closeout_date', label: '打烊紀錄' },
            service_configs: { keys: ['name'], conflict: 'owner_id,name', label: '服務定價' }
          };
        },
        cloudRowKey(table, row) {
          const config = this.versionedTableConfigs()[table];
          return config ? config.keys.map(key => String(row?.[key] ?? '')).join('::') : String(row?.id || '');
        },
        cloudFingerprint(row) {
          const clean = {};
          Object.keys(row || {}).sort().forEach(key => {
            if (['owner_id', 'version', 'created_at', 'updated_at', 'id'].includes(key)) return;
            clean[key] = row[key];
          });
          return JSON.stringify(clean);
        },
        captureCloudBaseline(snapshot) {
          const baseline = {};
          const configs = this.versionedTableConfigs();
          const local = this.buildCloudPayloads();
          Object.keys(configs).forEach(table => {
            baseline[table] = {};
            const localByKey = new Map((local[table] || []).map(row => [this.cloudRowKey(table, row), row]));
            (snapshot[table] || []).forEach(row => {
              const key = this.cloudRowKey(table, row);
              const localRow = localByKey.get(key);
              baseline[table][key] = {
                version: Number(row.version) || 1,
                fingerprint: this.cloudFingerprint(row),
                localFingerprint: localRow ? this.cloudFingerprint(localRow) : null,
                keyPayload: Object.fromEntries(configs[table].keys.map(key => [key, row?.[key]]))
              };
            });
          });
          this.cloudBaseline = markRaw(baseline);
        },
        setCloudBaselineRow(table, row, writtenPayload = null) {
          if (!this.cloudBaseline[table]) this.cloudBaseline[table] = {};
          const config = this.versionedTableConfigs()[table];
          const key = this.cloudRowKey(table, row);
          this.cloudBaseline[table][key] = {
            version: Number(row.version) || 1,
            fingerprint: this.cloudFingerprint(row),
            localFingerprint: writtenPayload ? this.cloudFingerprint(writtenPayload)
              : this.cloudBaseline[table][key]?.localFingerprint || null,
            keyPayload: Object.fromEntries(config.keys.map(field => [field, row?.[field]]))
          };
          this.applyLocalVersion(table, key, Number(row.version) || 1);
        },
        applyLocalVersion(table, key, version) {
          const configs = {
            customers: this.customers,
            orders: this.orders,
            expenses: this.expenses,
            inventory: this.inventory,
            service_configs: this.servicesConfig
          };
          const rows = configs[table];
          if (Array.isArray(rows)) {
            const config = this.versionedTableConfigs()[table];
            const row = rows.find(item => config.keys.map(field => String(item[field === 'customer_id' ? 'customerId' : field] ?? '')).join('::') === key);
            if (row) row.version = version;
          }
        },
        async fetchCurrentCloudRow(table, payload) {
          const config = this.versionedTableConfigs()[table];
          const filters = [`owner_id=eq.${encodeURIComponent(this.authUser.id)}`];
          config.keys.forEach(key => filters.push(`${encodeURIComponent(key)}=eq.${encodeURIComponent(payload[key])}`));
          const rows = await this.cloudRequest(table, { query: `select=*&${filters.join('&')}` });
          return Array.isArray(rows) ? rows[0] || null : null;
        },
        editableCloudBody(config, payload) {
          const body = { ...payload };
          ['owner_id', 'version', 'created_at', 'updated_at', 'id', ...config.keys].forEach(key => delete body[key]);
          return body;
        },
        makeVersionConflict(table, payload, cloudRow, operation = 'update') {
          const error = new Error('另一台裝置已修改這筆資料');
          error.code = 'VERSION_CONFLICT';
          error.conflict = {
            table,
            key: this.cloudRowKey(table, payload),
            label: this.versionedTableConfigs()[table]?.label || table,
            localPayload: payload,
            cloudRow,
            operation
          };
          return error;
        },
        cloudConflictFieldConfigs() {
          return {
            customers: [
              ['name', '顧客姓名'],
              ['gender', '性別'],
              ['merged_into_customer_id', '合併至顧客'],
              ['archived_at', '封存時間']
            ],
            orders: [
              ['order_date', '日期'],
              ['customer_id', '顧客'],
              ['service_name', '服務'],
              ['amount', '金額'],
              ['payment_method', '付款方式'],
              ['cash_amount', '現金付款'],
              ['topup_channel', '儲值收款'],
              ['correction_slip', '更正單'],
              ['correction_for_order_id', '更正原訂單'],
              ['correction_for_date', '更正原日期'],
              ['correction_reason', '更正原因'],
              ['actual_duration_minutes', '實際工時'],
              ['calendar_duration_minutes', '行事曆工時'],
              ['sync_status', '資料狀態']
            ],
            expenses: [
              ['expense_date', '日期'],
              ['category', '分類'],
              ['amount', '金額'],
              ['notes', '備註']
            ],
            inventory: [
              ['name', '品項'],
              ['stock', '庫存'],
              ['notes', '備註']
            ],
            crm_profiles: [
              ['customer_id', '顧客'],
              ['notes', 'CRM 備註'],
              ['formula', '配方與偏好']
            ],
            closeouts: [
              ['closeout_date', '日期'],
              ['expected_cash', '應有現金'],
              ['counted_cash', '實點現金'],
              ['difference', '帳實差額'],
              ['service_revenue', '服務營收'],
              ['cash', '現金'],
              ['transfer', '轉帳'],
              ['prepaid_out', '儲值扣款'],
              ['prepaid_in', '儲值進帳'],
              ['expenses', '支出'],
              ['net_profit', '淨利'],
              ['orders_count', '總筆數'],
              ['service_orders_count', '服務筆數'],
              ['topup_count', '儲值筆數'],
              ['note', '備註']
            ],
            service_configs: [
              ['name', '服務名稱'],
              ['duration_minutes', '預估時間'],
              ['price', '定價']
            ]
          };
        },
        cloudConflictFields(conflict = this.cloudConflict) {
          if (!conflict) return [];
          const configured = this.cloudConflictFieldConfigs()[conflict.table];
          const excluded = new Set(['owner_id', 'version', 'created_at', 'updated_at', 'id']);
          const keys = new Set([
            ...Object.keys(conflict.localPayload || {}),
            ...Object.keys(conflict.cloudRow || {})
          ]);
          const labels = new Map(configured || []);
          return [...new Set([...(labels.keys()), ...keys])].filter(key => !excluded.has(key))
            .map(key => [key, labels.get(key) || key]);
        },
        normalizeCloudCompareValue(value) {
          if (value === undefined || value === null || value === '') return null;
          if (typeof value === 'number') return Number.isFinite(value) ? value : null;
          if (typeof value === 'object') {
            return JSON.stringify(Object.keys(value).sort().reduce((acc, key) => {
              acc[key] = this.normalizeCloudCompareValue(value[key]);
              return acc;
            }, {}));
          }
          return String(value);
        },
        formatCloudConflictValue(table, field, value, conflict = this.cloudConflict, side = 'local') {
          if (conflict?.operation === 'delete' && side === 'local') return '本機要刪除此筆';
          if (value === undefined || value === null || value === '') return '空白';
          if (field === 'customer_id') {
            const customer = this.customerMap[value];
            return customer ? `${customer.name}（${this.shortCustomerId(value)}）` : this.shortCustomerId(value);
          }
          if (field === 'formula') {
            return this.compactFormulaSummary(value) || '尚未建立配方';
          }
          const moneyFields = new Set([
            'amount', 'cash_amount', 'expected_cash', 'counted_cash', 'difference',
            'service_revenue', 'cash', 'transfer', 'prepaid_out', 'prepaid_in',
            'cash_prepaid_in', 'transfer_prepaid_in', 'expenses', 'net_profit', 'price'
          ]);
          if (moneyFields.has(field)) return `NT$ ${this.formatNumber(value)}`;
          if (['duration_minutes', 'actual_duration_minutes', 'calendar_duration_minutes'].includes(field)) return `${this.formatNumber(value)} 分鐘`;
          if (field === 'stock') return `${this.formatNumber(value)} 件`;
          if (['orders_count', 'service_orders_count', 'topup_count'].includes(field)) return `${this.formatNumber(value)} 筆`;
          if (typeof value === 'object') return JSON.stringify(value, null, 2);
          return String(value);
        },
        cloudConflictRows(conflict = this.cloudConflict) {
          if (!conflict) return [];
          return this.cloudConflictFields(conflict).map(([field, label]) => {
            const localRaw = conflict.localPayload?.[field];
            const cloudRaw = conflict.cloudRow?.[field];
            const changed = conflict.operation === 'delete'
              || this.normalizeCloudCompareValue(localRaw) !== this.normalizeCloudCompareValue(cloudRaw);
            return {
              field,
              label,
              changed,
              local: this.formatCloudConflictValue(conflict.table, field, localRaw, conflict, 'local'),
              cloud: this.formatCloudConflictValue(conflict.table, field, cloudRaw, conflict, 'cloud')
            };
          }).filter(row => row.local !== '空白' || row.cloud !== '空白');
        },
        cloudConflictChangedCount(conflict = this.cloudConflict) {
          return this.cloudConflictRows(conflict).filter(row => row.changed).length;
        },
        cloudConflictSummaryText(conflict = this.cloudConflict) {
          if (!conflict) return '';
          const rows = this.cloudConflictRows(conflict);
          const preferred = rows.find(row => ['顧客姓名', '顧客', '日期', '服務', '品項', '服務名稱'].includes(row.label) && row.local !== '空白');
          const operationLabel = conflict.operation === 'delete' ? '刪除衝突' : '修改衝突';
          return `${conflict.label} · ${operationLabel}${preferred ? ` · ${preferred.local}` : ''}`;
        },
        async syncVersionedRow(table, payload, baselineRefreshed = false) {
          const config = this.versionedTableConfigs()[table];
          const key = this.cloudRowKey(table, payload);
          const baseline = this.cloudBaseline[table]?.[key];
          if (baseline && (baseline.localFingerprint || baseline.fingerprint) === this.cloudFingerprint(payload)) return false;
          if (!baseline && table === 'crm_profiles' && !payload.notes && !Object.keys(payload.formula || {}).length) return false;

          if (!baseline) {
            const rows = await this.cloudRequest(table, {
              method: 'POST',
              query: `on_conflict=${encodeURIComponent(config.conflict)}`,
              body: [{ ...payload, version: 1 }],
              prefer: 'resolution=ignore-duplicates,return=representation'
            });
            if (!Array.isArray(rows) || !rows.length) {
              const cloudRow = await this.fetchCurrentCloudRow(table, payload);
              if (cloudRow && this.comparableCloudRow(table, payload, cloudRow)) {
                this.setCloudBaselineRow(table, cloudRow, payload);
                return false;
              }
              throw this.makeVersionConflict(table, payload, cloudRow);
            }
            this.setCloudBaselineRow(table, rows[0], payload);
            return true;
          }

          const filters = [`owner_id=eq.${encodeURIComponent(this.authUser.id)}`, `version=eq.${baseline.version}`];
          config.keys.forEach(field => filters.push(`${encodeURIComponent(field)}=eq.${encodeURIComponent(payload[field])}`));
          const rows = await this.cloudRequest(table, {
            method: 'PATCH',
            query: filters.join('&'),
            body: this.editableCloudBody(config, payload),
            prefer: 'return=representation'
          });
          if (!Array.isArray(rows) || !rows.length) {
            const cloudRow = await this.fetchCurrentCloudRow(table, payload);
            const cloudFingerprint = this.cloudFingerprint(cloudRow);
            const payloadFingerprint = this.cloudFingerprint(payload);
            if (cloudRow && baseline && !baselineRefreshed && cloudFingerprint === baseline.fingerprint) {
              this.setCloudBaselineRow(table, cloudRow);
              return this.syncVersionedRow(table, payload, true);
            }
            if (cloudRow && (cloudFingerprint === payloadFingerprint || this.comparableCloudRow(table, payload, cloudRow))) {
              this.setCloudBaselineRow(table, cloudRow, payload);
              return false;
            }
            throw this.makeVersionConflict(table, payload, cloudRow);
          }
          this.setCloudBaselineRow(table, rows[0], payload);
          return true;
        },
        clearQueuedCloudSync() {
          if (this.cloudSyncTimer) {
            clearTimeout(this.cloudSyncTimer);
            this.cloudSyncTimer = null;
          }
          if (this.cloudUploadRetryTimer) clearTimeout(this.cloudUploadRetryTimer);
          this.cloudUploadRetryTimer = null;
          this.cloudSyncPending = false;
        },
        markCloudPendingWrite(reason = 'local_change') {
          if (this.cloudApplying || !this.cloudLastSync) return null;
          const pending = {
            at: new Date().toISOString(),
            reason,
            ownerId: this.authUser?.id || this.rowDeletionOwner()
          };
          this.cloudPendingWrite = pending;
          try {
            localStorage.setItem('momo_cloud_pending_write', JSON.stringify(pending));
          } catch (error) {
            this.cloudStatus = 'error';
            this.cloudMessage = '本機已儲存，但無法建立雲端待同步保護標記；請先匯出 JSON';
            this.showToast(this.cloudMessage, 'error', 9000);
          }
          return pending;
        },
        clearCloudPendingWrite() {
          if (this.cloudUploadRetryTimer) clearTimeout(this.cloudUploadRetryTimer);
          this.cloudUploadRetryTimer = null;
          this.cloudPendingWrite = null;
          localStorage.removeItem('momo_cloud_pending_write');
        },
        async syncVersionedChanges(payloads, resumeRows = null, orderDeletionLedger = null) {
          const owner = this.authUser.id;
          let changed = 0;
          const conflicts = [];
          const protectedOrders = [];
          const linkedOrders = new Set(payloads.prepaid_ledger.map(row => row.source_order_id).filter(Boolean));
          const blockedCustomers = new Set();
          const writeRow = async (table, payload) => {
            if (this.authUser?.id !== owner) throw new Error('登入帳號已變更，已停止上傳');
            if (await this.syncVersionedRow(table, payload)) {
              changed += 1;
              if (this.manualUpload) this.manualUpload.count++;
            }
          };
          const flushOrders = async () => {
            // A protected order might need ledger changes and must precede any new closeout.
            if (conflicts.length) throw conflicts[0];
            for (const payload of protectedOrders.splice(0)) await writeRow('orders', payload);
          };
          const independentTables = ['customers', 'orders', 'expenses', 'inventory'];
          for (const table of Object.keys(this.versionedTableConfigs())) {
            if (!independentTables.includes(table)) await flushOrders();
            for (const payload of payloads[table] || []) {
              if (resumeRows && !resumeRows[table]?.has(this.cloudRowKey(table, payload))) continue;
              if (table === 'orders' && (linkedOrders.has(payload.id) || !MomoCore.isDirectPayment(payload.payment_method) ||
                payload.correction_slip || payload.sync_status === 'cancelled')) {
                protectedOrders.push(payload);
                continue;
              }
              if (table === 'orders' && blockedCustomers.has(payload.customer_id)) continue;
              try {
                await writeRow(table, payload);
              } catch (error) {
                if (error.code !== 'VERSION_CONFLICT') throw error;
                conflicts.push(error);
                if (table === 'customers') blockedCustomers.add(payload.id);
              }
            }
          }
          // Keep dependent ledger operations out of a batch with unresolved orders/customers.
          // Unrelated row writes above have already been confirmed; their baselines are retained.
          await flushOrders();
          if (!resumeRows && this.authUser?.id === owner)
            await this.upsertCloudRows('prepaid_ledger', payloads.prepaid_ledger, 'id', true, new Set(payloads.orders.map(row => row.id)));
          if (orderDeletionLedger?.ids.size) {
            const cloudLedger = await this.fetchCloudRows('prepaid_ledger');
            if (this.authUser?.id !== owner) throw new Error('登入帳號已變更，已停止上傳');
            const appends = this.orderDeletionLedgerAppends(payloads, cloudLedger, orderDeletionLedger);
            if (!appends) throw new Error('雲端儲值分錄已有變動，未重複追加沖銷。');
            await this.upsertCloudRows('prepaid_ledger', appends, 'id', true, new Set(payloads.orders.map(row => row.id)));
            changed += appends.length;
            if (this.manualUpload) this.manualUpload.count += appends.length;
          }
          return changed;
        },
        hasLocalVersionedChanges(baselines = this.cloudBaseline) {
          if (!this.authUser || !Object.keys(baselines || {}).length) return false;
          const payloads = this.buildCloudPayloads();
          return Object.keys(this.versionedTableConfigs()).some(table =>
            (payloads[table] || []).some(row => {
              const baseline = baselines[table]?.[this.cloudRowKey(table, row)];
              if (!baseline && table === 'crm_profiles' && !row.notes && !Object.keys(row.formula || {}).length) return false;
              return !baseline || (baseline.localFingerprint || baseline.fingerprint) !== this.cloudFingerprint(row);
            })
          );
        },
        startCloudVersionPolling() {
          if (this.cloudVersionPollTimer) clearInterval(this.cloudVersionPollTimer);
          this.cloudVersionPollTimer = setInterval(() => {
            this.checkRemoteVersions();
            this.scheduleRowDeletionSync();
            this.scheduleCloudBackupWork();
          }, 60000);
        },
        canPullCloudChanges(owner) {
          return Boolean(owner && this.authUser?.id === owner && this.authSession?.access_token && this.online
            && this.cloudReady && !document.hidden && !this.storageRecoveryBlocked && !this.cloudRestorePending
            && !this.cloudPendingWrite && !this.cloudSyncTimer && !this.cloudSyncPending && !this.cloudApplying
            && !this.cloudSyncInFlight && !this.cloudConflict && !this.cloudReceiveReview && !this.deviceRecoveryBusy && !this.rowDeletionSyncing
            && !['loading', 'syncing'].includes(this.cloudStatus) && !localStorage.getItem('momo_cloud_pending_write'));
        },
        cloudPrepaidLocalRow(row) {
          return {
            id: row.id, customerId: row.customer_id, customerNameSnapshot: row.customer_name_snapshot,
            signedAmount: Number(row.signed_amount) || 0, amount: Math.abs(Number(row.signed_amount) || 0),
            kind: row.kind, bucket: row.bucket, date: row.effective_date, sourceOrderId: row.source_order_id || null,
            serviceName: row.service_name || '', paymentMethod: row.payment_method || '', note: row.note || '',
            reversalOfEntryId: row.reversal_of_entry_id || null, transferGroupId: row.transfer_group_id || null,
            systemManaged: Boolean(row.system_managed), createdAt: row.created_at
          };
        },
        prepaidPullSignature(entry) {
          return JSON.stringify([
            entry.id, entry.customerId, entry.customerNameSnapshot || '', Number(entry.signedAmount),
            entry.kind, entry.bucket, entry.date, entry.sourceOrderId || '', entry.serviceName || '',
            entry.paymentMethod || '', entry.note || '', entry.reversalOfEntryId || '', entry.transferGroupId || '',
            Boolean(entry.systemManaged), Date.parse(entry.createdAt) || entry.createdAt || ''
          ]);
        },
        applyCloudPrepaidAppend(rows, owner) {
          if (!this.canPullCloudChanges(owner)) return false;
          const block = message => {
            const error = new Error(message);
            error.code = 'CLOUD_PULL_PROTECTED';
            throw error;
          };
          const local = this.prepaidLedger;
          const rawLocal = localStorage.getItem('momo_prepaidLedger');
          if ((rawLocal || '[]') !== JSON.stringify(local))
            block('本機儲值帳本可能已在另一個分頁更新。請重新開啟 App，原資料不會被覆蓋。');
          const customers = new Set(this.customers.map(row => row.id));
          const orders = new Set(this.orders.map(row => row.id));
          const remote = new Map();
          for (const row of rows) {
            if (row.owner_id !== owner || !row.id || remote.has(row.id))
              block('雲端儲值分錄的帳號或識別碼不一致；未改動本機資料。');
            remote.set(row.id, this.cloudPrepaidLocalRow(row));
          }
          const ids = new Set(local.map(row => row.id));
          if (ids.size !== local.length || local.some(row => !remote.has(row.id)
            || this.prepaidPullSignature(remote.get(row.id)) !== this.prepaidPullSignature(row)))
            block('雲端和本機的舊儲值分錄不一致；為避免覆蓋原帳，已停止接收。');
          const additions = [...remote.values()].filter(row => !ids.has(row.id));
          if (!additions.length) return false;
          const detached = MomoCore.findDetachedPrepaidHistory([...remote.values()], orders);
          const transfers = new Map();
          for (const row of remote.values()) {
            if (!row.transferGroupId) continue;
            const group = transfers.get(row.transferGroupId) || [];
            group.push(row);
            transfers.set(row.transferGroupId, group);
          }
          if (additions.some(row => !customers.has(row.customerId)
            || !MomoCore.isValidISODate(row.date) || !Number.isSafeInteger(row.signedAmount) || !row.signedAmount
            || !['topup','debit','adjustment','reversal'].includes(row.kind) || !['topup','debit'].includes(row.bucket)
            || (row.sourceOrderId && !orders.has(row.sourceOrderId) && !detached.has(row.id))
            || (row.reversalOfEntryId && !remote.has(row.reversalOfEntryId))
            || (row.transferGroupId && (transfers.get(row.transferGroupId).length !== 2
              || transfers.get(row.transferGroupId).reduce((sum, entry) => sum + entry.signedAmount, 0) !== 0)))) {
            const waiting = new Error('新的儲值分錄還缺少對應的顧客、訂單或分錄，請稍後重新檢查；原帳已保留。');
            waiting.code = 'CLOUD_PULL_WAITING';
            throw waiting;
          }
          const next = [...local, ...additions];
          try { this.writeLocalStorageAtomically([['momo_prepaidLedger', JSON.stringify(next)]]); }
          catch (_) { block('新分錄已讀到，但這台裝置無法保存。請保留現有資料，暫時不要清除瀏覽器資料。'); }
          this.prepaidLedger = next;
          return true;
        },
        async readCloudChangeMarker(owner, tables) {
          if (this.cloudMarkerProbeLater?.owner === owner && Date.now() < this.cloudMarkerProbeLater.until) return null;
          try {
            const rows = await this.cloudRequest('momo_cloud_sync_markers', {
              query: `select=owner_id,table_name,revision&owner_id=eq.${encodeURIComponent(owner)}&order=table_name.asc&limit=9`,
              timeout: 4000,
              cache: 'no-store'
            });
            if (this.authUser?.id !== owner) return null;
            const allowed = new Set(tables);
            const revisions = new Map();
            if (!Array.isArray(rows) || rows.length > allowed.size) throw new Error('Invalid cloud marker');
            for (const row of rows) {
              if (row?.owner_id !== owner || !allowed.has(row.table_name) || revisions.has(row.table_name)
                || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.revision))
                throw new Error('Invalid cloud marker');
              revisions.set(row.table_name, row.revision);
            }
            this.cloudMarkerProbeLater = null;
            return JSON.stringify([...revisions.entries()].sort(([a], [b]) => a.localeCompare(b)));
          } catch (_) {
            // Older projects, unavailable grants or temporary errors still use the existing comparison.
            if (this.authUser?.id === owner) {
              this.cloudMarkerCheckpoint = null;
              this.cloudMarkerProbeLater = { owner, until: Date.now() + CLOUD_MARKER_FALLBACK_MS };
            }
            return null;
          }
        },
        canUseCloudStartupProof(owner) {
          return Boolean(owner && this.authUser?.id === owner && this.authSession?.access_token && this.online
            && !this.storageRecoveryBlocked && !this.cloudRestorePending && !this.cloudPendingWrite
            && !this.cloudConflict && !this.cloudReceiveReview && !this.cloudMigrationNeeded
            && !this.cloudApplying && !this.cloudSyncInFlight && !this.cloudSyncPending && !this.cloudSyncTimer
            && !this.deviceRecoveryBusy && !this.formActionBusy?.order
            && !localStorage.getItem('momo_restore_in_progress') && !localStorage.getItem('momo_cloud_restore_pending')
            && !localStorage.getItem('momo_cloud_pending_write'));
        },
        cloudStartupProofId(owner) {
          return JSON.stringify([this.authConfig.supabaseUrl, owner]);
        },
        cloudStartupProofStore(mode, operation) {
          return this.withDeviceStores('momohair-cloud-startup', ['proofs'], mode,
            tx => operation(tx.objectStore('proofs')), { openMs: 900, transactionMs: 1500 });
        },
        cloudStartupProofEntries() {
          return this.buildBusinessStorageEntries().filter(([key]) => key !== 'momo_operation_logs');
        },
        cloudStartupEntriesStillMatch(entries) {
          return entries.every(([key, value]) => localStorage.getItem(key) === value);
        },
        async cloudStartupDigest(entries) {
          if (!window.crypto?.subtle || typeof TextEncoder === 'undefined') return null;
          const encoder = new TextEncoder();
          const hashes = [];
          for (const [key, value] of entries) {
            const bytes = encoder.encode(`${key}\0${value === null ? 'missing' : 'value:' + value}`);
            const hash = await window.crypto.subtle.digest('SHA-256', bytes);
            hashes.push(Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join(''));
          }
          return hashes.join('.');
        },
        validCloudStartupBaseline(baseline) {
          const configs = this.versionedTableConfigs();
          if (!baseline || Object.keys(baseline).length !== Object.keys(configs).length) return false;
          return Object.entries(configs).every(([table, config]) => {
            const rows = baseline[table];
            return rows && typeof rows === 'object' && !Array.isArray(rows)
              && Object.entries(rows).every(([key, row]) => Number.isSafeInteger(row?.version) && row.version >= 1
                && typeof row.fingerprint === 'string' && (row.localFingerprint === null || typeof row.localFingerprint === 'string')
                && config.keys.every(field => typeof row.keyPayload?.[field] === 'string' && row.keyPayload[field])
                && this.cloudRowKey(table, row.keyPayload) === key);
          });
        },
        async writeCloudSyncCheckpoint(record) {
          await this.cloudStartupProofStore('readwrite', (store) => {
            const request = store.get(record.id);
            request.onsuccess = () => {
              const existing = request.result;
              if (existing?.syncAt > record.syncAt || (existing?.syncAt === record.syncAt && existing?.digest && !record.digest)) return;
              if (this.cloudStartupProofId(this.authUser?.id) !== record.id
                || this.cloudLastSync !== record.syncAt || this.cloudPendingWrite
                || localStorage.getItem('momo_cloud_pending_write') || this.cloudBaseline !== record.baseline) return;
              store.put(record);
            };
            return request;
          });
        },
        async saveCloudResumeCheckpoint(owner = this.authUser?.id) {
          try {
            if (!owner || this.authUser?.id !== owner || !this.cloudReady || !this.cloudLastSync || this.cloudPendingWrite
              || !this.validCloudStartupBaseline(this.cloudBaseline) || this.hasLocalVersionedChanges()) return;
            await this.writeCloudSyncCheckpoint({ id: this.cloudStartupProofId(owner), version: this.appVersion,
              syncAt: this.cloudLastSync, checkedAt: Date.now(), baseline: this.cloudBaseline });
          } catch (_) { /* Never fall back to a second copy in the accounting storage. */ }
        },
        async saveCloudStartupProof(owner, marker) {
          try {
            if (marker === null || !this.cloudReady || !this.canUseCloudStartupProof(owner)
              || !this.cloudLastSync || this.hasLocalVersionedChanges()) return;
            const id = this.cloudStartupProofId(owner);
            const baseline = this.cloudBaseline;
            const entries = this.cloudStartupProofEntries();
            if (!this.cloudStartupEntriesStillMatch(entries)) return;
            const digest = await this.cloudStartupDigest(entries);
            if (!digest || !this.canUseCloudStartupProof(owner) || this.cloudStartupProofId(owner) !== id
              || this.cloudBaseline !== baseline || !this.cloudStartupEntriesStillMatch(entries)) return;
            await this.writeCloudSyncCheckpoint({ id, version: this.appVersion, syncAt: this.cloudLastSync,
              marker, digest, checkedAt: Date.now(), baseline });
          } catch (_) { /* Optional checkpoint failure must never affect sync. */ }
        },
        async tryVerifiedCloudStartup(owner, marker) {
          try {
            if (marker === null || !this.canUseCloudStartupProof(owner)
              || localStorage.getItem(this.cloudMigrationKey()) !== '1' || !this.cloudLastSync) return false;
            const id = this.cloudStartupProofId(owner);
            const proof = await this.cloudStartupProofStore('readonly', store => store.get(id));
            const age = Date.now() - proof?.checkedAt;
            if (!proof || proof.id !== id || proof.version !== this.appVersion
              || !(age >= 0 && age < CLOUD_STARTUP_PROOF_MAX_AGE) || !this.validCloudStartupBaseline(proof.baseline)) return false;
            if (!proof.digest) return proof.syncAt === this.cloudLastSync && this.hasLocalVersionedChanges(proof.baseline) ? 'review_local' : false;
            const entries = this.cloudStartupProofEntries();
            if (!this.cloudStartupEntriesStillMatch(entries)) return 'review_local';
            const digest = await this.cloudStartupDigest(entries);
            if (!digest || !this.canUseCloudStartupProof(owner) || this.cloudStartupProofId(owner) !== id) return false;
            if (digest !== proof.digest || !this.cloudStartupEntriesStillMatch(entries)) return 'review_local';
            if (proof.marker !== marker) return false;
            this.cloudBaseline = markRaw(proof.baseline);
            this.cloudMarkerCheckpoint = { owner, marker, checkedAt: proof.checkedAt };
            return true;
          } catch (_) { return false; }
        },
        orderDeletionLedgerAppends(payloads, remoteRows, plan) {
          const remote = new Map(remoteRows.map(row => [row.id, row]));
          const missing = payloads.prepaid_ledger.filter(row => !remote.has(row.id));
          if (missing.some(row => !plan.ids.has(row.source_order_id) || row.transfer_group_id || row.reversal_of_entry_id) ||
              payloads.prepaid_ledger.some(row => remote.has(row.id) && !this.comparableCloudRow('prepaid_ledger', row, remote.get(row.id)))) return null;
          const relevantRows = remoteRows.filter(row => plan.ids.has(row.source_order_id));
          const expected = MomoCore.planPrepaidLedgerReconciliation(plan.orders, relevantRows.map(this.cloudPrepaidLocalRow), {
            resolveCustomerId: id => this.resolveMergedCustomerId(id)
          });
          const signature = row => JSON.stringify([row.sourceOrderId, row.customerId, row.date, row.bucket, row.kind, Number(row.signedAmount)]);
          const expectedKeys = expected.map(signature).sort();
          const missingKeys = missing.map(this.cloudPrepaidLocalRow).map(signature).sort();
          return JSON.stringify(expectedKeys) === JSON.stringify(missingKeys) ? missing : null;
        },
        async resumePendingCloudEdits(owner, snapshot) {
          const raw = localStorage.getItem('momo_cloud_pending_write');
          const pending = safeParse(raw, null);
          const canResume = () => this.authUser?.id === owner && this.authSession?.access_token && this.online &&
            !this.storageRecoveryBlocked && !this.cloudRestorePending && !this.deviceRecoveryBusy && !this.cloudSyncInFlight &&
            !this.formActionBusy?.order && !this.cloudConflict && this.cloudLastSync &&
            !localStorage.getItem('momo_restore_in_progress') && !localStorage.getItem('momo_cloud_restore_pending') &&
            localStorage.getItem(this.cloudMigrationKey()) === '1' && raw === localStorage.getItem('momo_cloud_pending_write');
          if (!pending || pending.ownerId !== owner || !['local_change', 'calendar_sync'].includes(pending.reason)
            || !(Date.parse(pending.at) >= Date.parse(this.cloudLastSync)) || !canResume()) return false;
          const id = this.cloudStartupProofId(owner);
          let proof;
          try { proof = await this.cloudStartupProofStore('readonly', store => store.get(id)); } catch (_) {}
          if (!canResume()) return false;
          const trusted = proof?.id === id && proof.syncAt === this.cloudLastSync && this.validCloudStartupBaseline(proof.baseline);
          if (this.manualCloudMode && !trusted) return false; // Old version numbers alone do not prove an intended edit.
          const payloads = this.buildCloudPayloads();
          const initial = this.findCloudReceiveConflict(snapshot);
          if (initial && !initial.table) return false; // Missing local IDs/relationships can't prove a safe edit.
          const ledger = new Map((snapshot.prepaid_ledger || []).map(row => [row.id, row]));
          if (payloads.prepaid_ledger.some(row => ledger.has(row.id) && !this.comparableCloudRow('prepaid_ledger', row, ledger.get(row.id)))) return false;
          const awaitingLedger = new Set(payloads.prepaid_ledger.filter(row => !ledger.has(row.id)).map(row => row.source_order_id));
          const linkedOrders = new Set([...ledger.values(), ...payloads.prepaid_ledger].map(row => row.source_order_id).filter(Boolean));
          const oldOrders = new Map((snapshot.orders || []).map(row => [row.id, row]));
          const localOrders = new Map(this.orders.map(order => [order.id, order]));
          const localOrderPayloads = new Map(payloads.orders.map(row => [row.id, row]));
          const lockedDates = new Set((snapshot.closeouts || []).map(row => row.closeout_date));
          const correctionSources = new Map((this.operationLogs || []).filter(log => log.action === 'locked_order_delete_correction_slip')
            .flatMap(log => (Array.isArray(log.meta?.correctionOrderIds) ? log.meta.correctionOrderIds : []).map(id => [id, log.meta.orderId])));
          const cloudOtherDeletionCorrections = new Set((snapshot.orders || []).filter(row => row.sync_status !== 'cancelled' &&
            row.correction_for_order_id && !correctionSources.has(row.id) && this.isLockedOrderDeletionCorrection(row.id, row.correction_reason))
            .map(row => row.correction_for_order_id));
          const deletionPlan = { ids: new Set(), orders: [] };
          const legacyRows = { orders: this.orders, expenses: this.expenses, inventory: this.inventory };
          const legacyVersions = Object.fromEntries(Object.entries(legacyRows).map(([table, rows]) => [table, new Map(rows.map(row => [row.id, row.version]))]));
          const baseline = trusted ? { ...proof.baseline } : {};
          const resumeRows = {};
          const configs = this.versionedTableConfigs();
          for (const [table, config] of Object.entries(configs)) {
            const previous = baseline[table] = Object.assign(Object.create(null), baseline[table]);
            const remote = new Map((snapshot[table] || []).map(row => [this.cloudRowKey(table, row), row]));
            const rows = new Map(payloads[table].map(row => [this.cloudRowKey(table, row), row]));
            // Do not infer deletes or re-create deleted records during automatic recovery.
            const queuedDeletes = ['expenses', 'inventory'].includes(table) ? this.pendingRowDeletionIds(owner, table) : null;
            if (trusted && Object.keys(previous).some(key => !rows.has(key) && !queuedDeletes?.has(key))) return false;
            resumeRows[table] = new Set();
            for (const [key, row] of rows) {
              const other = remote.get(key);
              const prior = previous[key];
              const unchanged = prior && (prior.localFingerprint || prior.fingerprint) === this.cloudFingerprint(row);
              const matchesCloud = this.comparableCloudRow(table, row, other);
              if (table === 'orders' && awaitingLedger.has(key) && unchanged && !matchesCloud) return false;
              let deletion = false;
              let correction = false;
              if (table === 'orders' && (awaitingLedger.has(key) || (!unchanged && !matchesCloud))) {
                const order = localOrders.get(key);
                const sourceId = correctionSources.get(key);
                const source = oldOrders.get(sourceId);
                const dateLocked = date => lockedDates.has(date) || this.isDateLocked(date);
                const sameBusinessFields = other && this.comparableCloudRow('orders',
                  { ...row, source: other.source, sync_status: other.sync_status }, other);
                correction = Boolean(row.correction_slip && order?.correctionSlip && source && row.correction_for_order_id === sourceId &&
                  !cloudOtherDeletionCorrections.has(sourceId) &&
                  row.correction_for_date === source.order_date && lockedDates.has(source.order_date) && !dateLocked(row.order_date) &&
                  this.comparableCloudRow('orders', localOrderPayloads.get(sourceId) || {}, source) && (!other || matchesCloud));
                const sameBaseline = other && prior?.version === Number(other.version) && prior.fingerprint === this.cloudFingerprint(other);
                deletion = Boolean(order?.deletedAt && row.sync_status === 'cancelled' && !row.correction_slip && !dateLocked(row.order_date) &&
                  (sameBusinessFields || sameBaseline || (!other && trusted && !prior && MomoCore.isDirectPayment(row.payment_method))));
                if (deletion || correction) {
                  deletionPlan.ids.add(key);
                  deletionPlan.orders.push({ ...order });
                }
              }
              if (unchanged || matchesCloud ||
                (!other && table === 'crm_profiles' && !row.notes && !Object.keys(row.formula || {}).length)) continue;
              if (table === 'closeouts' || (table === 'service_configs' && !prior)) return false;
              if (table === 'customers' && [row, other].filter(Boolean).some(item => item.archived_at || item.merged_into_customer_id)) return false;
              if (table === 'orders' && !deletion && !correction && (linkedOrders.has(key) || ![row, other].filter(Boolean).every(item =>
                MomoCore.isDirectPayment(item.payment_method) && !item.correction_slip && item.sync_status !== 'cancelled'))) return false;
              if (!trusted && !(correction && !other)) {
                // Older installs can resume only existing rows with a known, unchanged server version.
                const version = legacyVersions[table]?.get(key);
                if (!other || !Number.isSafeInteger(version) || version < 1 || version !== Number(other.version)) return false;
                previous[key] = { version, fingerprint: this.cloudFingerprint(other), localFingerprint: null,
                  keyPayload: Object.fromEntries(config.keys.map(field => [field, other[field]])) };
              } else if (prior && !other) return false;
              resumeRows[table].add(key);
            }
          }
          if (!this.orderDeletionLedgerAppends(payloads, [...ledger.values()], deletionPlan)) return false;
          // Already-matching rows need a verified read, not an empty push that briefly looks
          // synced with an incomplete in-memory baseline.
          if (!Object.values(resumeRows).some(keys => keys.size)) return false;
          if (!canResume()) return false;
          this.cloudPendingWrite = pending;
          this.cloudBaseline = markRaw(baseline);
          this.cloudReceiveReview = null;
          this.cloudMigrationNeeded = false;
          this.cloudReady = true;
          // After confirmed uploads compare again and receive independent updates from other devices.
          const synced = await this.pushCloudSnapshot(false, { resumeRows, checkpoint: false, orderDeletionLedger: deletionPlan });
          if (synced && !this.cloudPendingWrite && !localStorage.getItem('momo_cloud_pending_write')) {
            const received = await this.reloadCloudData(true);
            if (!received) {
              this.cloudReady = false;
              this.scheduleDeviceCloudRetry();
            }
          } else {
            this.cloudReady = false;
            this.scheduleDeviceCloudRetry();
          }
          return true;
        },
        async uploadLoggedOrdinaryEdits(owner, snapshot) {
          const raw = localStorage.getItem('momo_cloud_pending_write');
          const pending = safeParse(raw, null);
          const since = Date.parse(this.cloudLastSync);
          const result = { uploaded: 0, conflicts: [], baseline: null };
          const scope = () => this.authUser?.id === owner && this.authSession?.access_token && this.online &&
            !this.storageRecoveryBlocked && !this.cloudRestorePending && !this.deviceRecoveryBusy && !this.cloudSyncInFlight &&
            !this.formActionBusy?.order && !this.cloudConflict && localStorage.getItem(this.cloudMigrationKey()) === '1' &&
            !localStorage.getItem('momo_restore_in_progress') && !localStorage.getItem('momo_cloud_restore_pending') &&
            raw === localStorage.getItem('momo_cloud_pending_write');
          // An authenticated account and its own pending marker are required even for insert-only recovery.
          if (!pending || pending.ownerId !== owner || !['local_change','calendar_sync'].includes(pending.reason) ||
            !(Date.parse(pending.at) >= since) || !scope()) return result;
          const proofId = this.cloudStartupProofId(owner);
          try {
            const proof = await this.cloudStartupProofStore('readonly', store => store.get(proofId));
            if (proof?.id === proofId && proof.syncAt === this.cloudLastSync && this.validCloudStartupBaseline(proof.baseline))
              result.baseline = proof.baseline;
          } catch (_) { /* Older phones may have no saved comparison. */ }
          if (!scope()) return result;
          const logs = safeParse(localStorage.getItem('momo_operation_logs'), []);
          const actions = {
            order_create: ['orders', 'orderId', true], order_correction: ['orders', 'orderId', false],
            expense_create: ['expenses', 'expenseId', true], expense_update: ['expenses', 'expenseId', false],
            inventory_create: ['inventory', 'itemId', true], inventory_update: ['inventory', 'itemId', false]
          };
          const intents = new Map();
          const soleDeviceOwner = Object.keys(localStorage).filter(key => key.startsWith('momo_cloud_migrated_') && localStorage.getItem(key) === '1').length === 1;
          for (const log of Array.isArray(logs) ? logs : []) {
            if (!log || !Object.hasOwn(actions, log.action) || !(Date.parse(log.at) >= since)) continue;
            if (log.meta?.syncOwnerId !== owner && (log.meta?.syncOwnerId || !soleDeviceOwner)) continue;
            const [table, key, insert] = actions[log.action];
            const id = log.meta?.[key];
            if (typeof id !== 'string' || !id) continue;
            const entry = `${table}|${id}`;
            // A recent create followed by an edit still represents an insert, never an overwrite of a collision.
            if (!intents.has(entry) || insert) intents.set(entry, { table, id, insert });
          }
          const payloads = this.buildCloudPayloads();
          const editableTables = ['orders', 'expenses', 'inventory'];
          const index = (source) => Object.fromEntries(editableTables.map(table => [table, new Map(source[table].map(row => [row.id, row]))]));
          const local = index(this), payload = index(payloads), byCloud = index(snapshot);
          const calendarKeys = new Set(snapshot.orders.flatMap(this.calendarAppendKeys));
          if (this.manualCloudMode) for (const order of this.orders) {
            if (order.manualCalendarOwner === owner && order.version == null && !order.deletedAt &&
              order.source === 'google_calendar' && order.syncStatus === 'active' && MomoCore.isDirectPayment(order.paymentMethod))
              intents.set(`orders|${order.id}`, { table:'orders', id:order.id, insert:true, calendar:true });
          }
          for (const table of editableTables) {
            for (const [id, row] of payload[table]) {
              const prior = result.baseline?.[table]?.[id];
              const other = byCloud[table].get(id);
              const key = `${table}|${id}`;
              if (intents.has(key) || this.comparableCloudRow(table, row, other)) continue;
              const version = local[table].get(id)?.version;
              // Without a log, accept only a verified local change or an existing row whose
              // original server version is still current; never infer a creation or a deletion.
              if ((prior?.localFingerprint && prior.localFingerprint !== this.cloudFingerprint(row)) ||
                (!this.manualCloudMode && !prior && other && Number.isSafeInteger(version) && version > 0 && version === Number(other.version)))
                intents.set(key, { table, id, insert: false });
            }
          }
          const cloudCustomers = new Map(snapshot.customers.map(row => [row.id, row]));
          const localCustomers = new Map(payloads.customers.map(row => [row.id, row]));
          const otherCustomers = new Set(snapshot.customers.map(row => MomoCore.customerTitleKey(row.name)));
          const ledgerLinks = new Set([...snapshot.prepaid_ledger, ...payloads.prepaid_ledger].map(row => row.source_order_id));
          const pendingDeletes = Object.fromEntries(['expenses','inventory'].map(table => [table, this.pendingRowDeletionIds(owner, table)]));
          const locked = new Set(snapshot.closeouts.map(row => row.closeout_date));
          const selectableDate = date => MomoCore.isValidISODate(date) && !locked.has(date) && !this.isDateLocked(date);
          const sameCalendarIdentity = (row, other) => row.source === other.source && (row.source_event_id || null) === (other.source_event_id || null) &&
            (row.source !== 'google_calendar' || Boolean(row.source_event_id) && row.external_order_id === other.external_order_id);
          const direct = row => row && !row.correction_slip && row.sync_status === 'active' && MomoCore.isDirectPayment(row.payment_method) &&
            ((row.source === 'manual' && !row.source_event_id) || (row.source === 'google_calendar' && row.source_event_id));
          const put = async (table, row, other) => {
            if (!scope()) return null;
            const config = this.versionedTableConfigs()[table];
            const rows = await this.cloudRequest(table, other ? {
              method: 'PATCH', query: `owner_id=eq.${encodeURIComponent(owner)}&id=eq.${encodeURIComponent(row.id)}&version=eq.${Number(other.version)}`,
              body: this.editableCloudBody(config, row), prefer: 'return=representation'
            } : {
              method: 'POST', query: 'on_conflict=id', body: [{ ...row, version: 1 }], prefer: 'resolution=ignore-duplicates,return=representation'
            });
            return Array.isArray(rows) && rows.find(saved => saved.owner_id === owner && saved.id === row.id && this.comparableCloudRow(table, row, saved));
          };
          const rememberConflict = (table, row, other) => {
            if (!other || other.owner_id !== owner || this.comparableCloudRow(table, row, other)) return;
            const conflict = this.makeVersionConflict(table, row, other).conflict;
            if (this.canResolveCloudConflict(conflict, 'local')) result.conflicts.push(conflict);
          };
          for (const { table, id, insert, calendar } of intents.values()) {
            if (!scope()) break;
            const row = payload[table].get(id), original = local[table].get(id), other = byCloud[table].get(id);
            const dateField = { orders: 'order_date', expenses: 'expense_date' }[table];
            if (!row || row.owner_id !== owner || (dateField && (!selectableDate(row[dateField]) || Number(row.amount) <= 0))) continue;
            if (pendingDeletes[table]?.has(id)) continue;
            const prior = result.baseline?.[table]?.[id];
            if (prior?.localFingerprint === this.cloudFingerprint(row) || this.comparableCloudRow(table, row, other)) continue;
            if (insert) {
              const prefix = { orders: 'ord', expenses: 'exp', inventory: 'inv' }[table];
              if (prior || other || (calendar ? id !== `gcal_${row.source_event_id}` || this.calendarAppendKeys(row).some(key=>calendarKeys.has(key))
                : !new RegExp(`^${prefix}_[a-z0-9]+$`, 'i').test(id))) continue;
            } else if (!other || other.owner_id !== owner || (dateField && !selectableDate(other[dateField]))) continue;
            if (table === 'orders') {
              if (!direct(row) || ledgerLinks.has(id) || (insert && !calendar && row.source !== 'manual') ||
                (other && (!direct(other) || !sameCalendarIdentity(row, other)))) continue;
              if (row.customer_id && !cloudCustomers.has(row.customer_id)) {
                const customer = localCustomers.get(row.customer_id);
                const name = MomoCore.customerTitleKey(customer?.name);
                if (!insert || !customer || !name || otherCustomers.has(name) || customer.archived_at || customer.merged_into_customer_id ||
                  !String(customer.id).startsWith('cust_') || !(Date.parse(customer.created_at) >= since)) continue;
                if (!await put('customers', customer, null)) continue;
                cloudCustomers.set(customer.id, customer);
                otherCustomers.add(name);
                result.uploaded++;
              }
            }
            if (other) {
              const remoteVersion = Number(other.version);
              const knownVersion = prior?.version ?? original?.version;
              const cloudUnchanged = prior?.fingerprint === this.cloudFingerprint(other);
              if (!(Number.isSafeInteger(knownVersion) && knownVersion > 0 && knownVersion === remoteVersion) && !cloudUnchanged) {
                if (Number.isSafeInteger(knownVersion) && knownVersion > 0 && remoteVersion > knownVersion) rememberConflict(table, row, other);
                continue;
              }
            }
            const saved = await put(table, row, other);
            if (saved) {
              result.uploaded++;
              if (calendar) this.calendarAppendKeys(row).forEach(key=>calendarKeys.add(key));
            }
            else if (other && scope()) {
              const latest = await this.fetchCurrentCloudRow(table, row);
              if (scope() && Number(latest?.version) > Number(other.version)) rememberConflict(table, row, latest);
            }
          }
          return result;
        },
        async checkRemoteVersions() {
          const owner = this.authUser?.id;
          if (this.manualCloudMode && (this.cloudPendingWrite || this.visibleRowDeletionQueue.length || this.cloudReceiveReview)) {
            if (this.cloudVersionChecking || this.manualUpload || this.cloudStatus === 'loading' || this.storageRecoveryBlocked || this.cloudRestorePending ||
              !this.online || !owner || !this.authSession?.access_token || document.hidden || localStorage.getItem(this.cloudMigrationKey()) !== '1') return;
            this.cloudVersionChecking = true;
            try {
              const marker = await this.readCloudChangeMarker(owner, [...Object.keys(this.versionedTableConfigs()), 'prepaid_ledger']);
              if (marker !== null && this.manualReadMarker === marker && this.manualReadOwner === owner) return;
              if (await this.receiveIndependentCloudRows(owner, await this.fetchCloudSnapshot())) {
                this.manualReadMarker = marker;
                this.manualReadOwner = owner;
              }
            } catch (error) { this.recordCloudSyncFailure('接收其他裝置更新', error); }
            finally { this.cloudVersionChecking = false; }
            return;
          }
          if (this.cloudVersionChecking || !this.canPullCloudChanges(owner)) return;
          this.cloudVersionChecking = true;
          try {
            const configs = this.versionedTableConfigs();
            const marker = await this.readCloudChangeMarker(owner, [...Object.keys(configs), 'prepaid_ledger']);
            if (!this.canPullCloudChanges(owner)) return;
            const checkpoint = this.cloudMarkerCheckpoint;
            const checkpointAge = Date.now() - (checkpoint?.checkedAt || 0);
            if (marker !== null && checkpoint?.owner === owner && checkpoint.marker === marker
              && !this.cloudPullIssue && checkpointAge >= 0 && checkpointAge < CLOUD_MARKER_FULL_CHECK_MS) {
              this.cloudPullFailures = 0;
              return;
            }
            // Record only the marker read BEFORE reconciliation. Changes arriving during the
            // scan will necessarily have a different marker at the next poll.
            const rememberMarker = () => {
              this.cloudMarkerCheckpoint = marker === null ? null : { owner, marker, checkedAt: Date.now() };
              if (marker !== null) this.saveCloudStartupProof(owner, marker);
            };
            let changed = false;
            for (const [table, config] of Object.entries(configs)) {
              const fields = [...config.keys, 'version'].join(',');
              const rows = await this.fetchCloudRows(table, `select=${fields}`);
              const remote = Object.fromEntries((rows || []).map(row => [this.cloudRowKey(table, row), Number(row.version) || 1]));
              const local = this.cloudBaseline[table] || {};
              if (Object.keys(remote).length !== Object.keys(local).length
                || Object.entries(remote).some(([key, version]) => local[key]?.version !== version)) {
                changed = true;
                break;
              }
            }
            let ledgerChanged = false;
            if (!changed) {
              const identifiers = await this.fetchCloudRows('prepaid_ledger', 'select=id');
              const seen = new Set(identifiers.map(row => row.id));
              ledgerChanged = seen.size !== this.prepaidLedger.length || this.prepaidLedger.some(row => !seen.has(row.id));
            }
            if (!this.canPullCloudChanges(owner)) return;
            if (!changed && !ledgerChanged) {
              rememberMarker();
              this.cloudPullFailures = 0;
              this.cloudPullIssue = '';
              return;
            }
            if (this.hasLocalVersionedChanges()) {
              this.cloudMessage = '另一台裝置有更新；完成本機修改時會進行版本檢查';
              return;
            }
            if (changed) {
              const snapshot = await this.fetchCloudSnapshot();
              if (!this.canPullCloudChanges(owner) || this.hasLocalVersionedChanges()) return;
              if (this.findCloudReceiveConflict(snapshot, true)) {
                this.setCloudReceiveReview(snapshot);
                return;
              }
              if (!await this.receiveCloudSnapshot(snapshot, { owner })) return;
            } else {
              const ledger = await this.fetchCloudRows('prepaid_ledger');
              if (!this.canPullCloudChanges(owner) || this.hasLocalVersionedChanges()) return;
              if (!this.applyCloudPrepaidAppend(ledger, owner)) return;
            }
            rememberMarker();
            this.cloudPullFailures = 0;
            this.cloudPullIssue = '';
            this.cloudLastSync = new Date().toISOString();
            try { localStorage.setItem('momo_cloud_last_sync', this.cloudLastSync); } catch (_) {}
            this.saveCloudResumeCheckpoint(owner);
            this.cloudMessage = `已接收其他裝置更新 · ${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`;
          } catch (error) {
            if (this.authUser?.id !== owner) return;
            if (++this.cloudPullFailures >= 2 || error?.code === 'CLOUD_PULL_PROTECTED') {
              this.cloudPullIssue = ['CLOUD_PULL_PROTECTED','CLOUD_PULL_WAITING'].includes(error?.code)
                ? error.message : '暫時讀不到其他裝置的更新。本機帳目仍保留，請確認網路後重新檢查。';
            }
            console.warn('Remote version check skipped:', error);
          } finally {
            this.cloudVersionChecking = false;
          }
        },
        async receiveIndependentCloudRows(owner, snapshot) {
          if (this.authUser?.id !== owner || this.manualUpload || this.deviceRecoveryBusy || this.syncing || this.cloudApplying ||
            this.storageRecoveryBlocked || this.cloudRestorePending || localStorage.getItem('momo_restore_in_progress')) return false;
          const id = this.cloudStartupProofId(owner);
          let proof;
          try { proof = await this.cloudStartupProofStore('readonly', store => store.get(id)); } catch (_) {}
          if (this.authUser?.id !== owner || this.manualUpload || this.deviceRecoveryBusy || this.syncing || this.cloudApplying ||
            this.storageRecoveryBlocked || this.cloudRestorePending || localStorage.getItem('momo_restore_in_progress')) return false;
          const proofBaseline = proof?.id === id && proof.syncAt === this.cloudLastSync && this.validCloudStartupBaseline(proof.baseline) ? proof.baseline : {};
          const ledgerOrders = new Set([...snapshot.prepaid_ledger.map(row => row.source_order_id), ...this.prepaidLedger.map(row => row.sourceOrderId)]);
          const locked = new Set(snapshot.closeouts.map(row => row.closeout_date));
          const payloads = this.buildCloudPayloads();
          const entries = [], models = {}, receipts = [], expected = new Map();
          for (const table of ['orders','expenses','inventory']) {
            const storageKey = `momo_${table}`;
            const raw = localStorage.getItem(storageKey);
            const stored = safeParse(raw, []);
            if (!Array.isArray(stored) || JSON.stringify(stored.map(this.orderDeletionProperties)) !== JSON.stringify(this[table].map(this.orderDeletionProperties))) continue;
            const masked = table === 'orders' ? new Set() : this.pendingRowDeletionIds(owner, table, true);
            const byId = new Map(this[table].map(row => [row.id,row]));
            const byPayload = new Map(payloads[table].map(row => [row.id,row]));
            const orderIds = table === 'orders' ? new Set(this.orders.flatMap(this.calendarAppendKeys)) : new Set();
            let changed = false;
            for (const remote of snapshot[table]) {
              const key = remote.id, local = byId.get(key), payload = byPayload.get(key);
              const prior = this.cloudBaseline[table]?.[key] || proofBaseline[table]?.[key];
              if (remote.owner_id !== owner || masked.has(key) || (local && (!payload || !(prior?.localFingerprint && prior.localFingerprint === this.cloudFingerprint(payload))))) continue;
              if (table === 'orders' && (ledgerOrders.has(key) || !MomoCore.isDirectPayment(remote.payment_method) || remote.correction_slip ||
                locked.has(remote.order_date) || this.isDateLocked(remote.order_date) || (remote.customer_id && !this.rawCustomerMap[remote.customer_id]) ||
                (local && (!MomoCore.isDirectPayment(local.paymentMethod) || local.correctionSlip || this.isDateLocked(local.date))) ||
                (!local && this.calendarAppendKeys(remote).some(id => orderIds.has(id))))) continue;
              if (local && (this.comparableCloudRow(table, payload, remote) && local.version === Number(remote.version))) continue;
              const model = table === 'orders' ? this.cloudOrderLocalRow(remote, this.rawCustomerMap[remote.customer_id])
                : table === 'expenses' ? this.cloudExpenseLocalRow(remote) : this.cloudInventoryLocalRow(remote, local && this.inventorySafetyStock(local));
              byId.set(key, model);
              if (table === 'orders') this.calendarAppendKeys(remote).forEach(id => orderIds.add(id));
              receipts.push([table,remote]);
              changed = true;
            }
            if (changed) { models[table] = [...byId.values()]; entries.push([storageKey, JSON.stringify(models[table])]); expected.set(storageKey,raw); }
          }
          if (entries.length) {
            await this.withTemporaryBusinessWrite(archive => {
              if (archive.owner !== owner || this.manualUpload || [...expected].some(([key,raw])=>localStorage.getItem(key)!==raw))
                throw new Error('裝置的資料剛有變動，這次未套用雲端更新。');
              this.commitDeviceReplacement(entries, archive);
              Object.assign(this, models);
              const next = this.buildCloudPayloads();
              for (const [table,row] of receipts) this.setCloudBaselineRow(table,row,next[table].find(item=>item.id===row.id));
            });
          }
          return true;
        },
        async receiveCloudSnapshot(snapshot, { owner = this.authUser?.id, only = null, establishAt = null } = {}) {
          const pending = localStorage.getItem('momo_cloud_pending_write');
          const review = this.cloudReceiveReview;
          return this.withTemporaryBusinessWrite(archive => {
            if (!owner || owner !== this.authUser?.id || owner !== archive.owner || this.cloudRestorePending
              || pending !== localStorage.getItem('momo_cloud_pending_write') || review !== this.cloudReceiveReview)
              throw new Error('本機或登入狀態已變更，未套用雲端資料');
            const applied = this.applyCloudSnapshot(snapshot, {
              only,
              commit: entries => this.commitDeviceReplacement(establishAt ? [...entries,
                ['momo_cloud_pending_write', null], [this.cloudMigrationKey(), '1'], ['momo_cloud_last_sync', establishAt]
              ] : entries, archive)
            });
            if (applied && establishAt) this.cloudPendingWrite = null;
            return applied;
          });
        },
        cloudOrderLocalRow(row, customer) {
          return {
            id: row.id,
            date: row.order_date,
            customerId: row.customer_id,
            customerName: customer?.name || row.customer_name_snapshot || '未知顧客',
            gender: customer?.gender || '女',
            serviceName: row.service_name,
            category: row.category || '',
            amount: Number(row.amount) || 0,
            paymentMethod: row.payment_method,
            cashAmount: row.cash_amount === null ? null : Number(row.cash_amount),
            topupChannel: row.topup_channel || (row.payment_method === '儲值進帳' ? '現金' : null),
            source: row.source === MANUAL_ORDER_CANCELLATION_SOURCE ? (row.source_event_id ? 'google_calendar' : 'manual') : row.source || null,
            correctionSlip: Boolean(row.correction_slip),
            correctionForOrderId: row.correction_for_order_id || null,
            correctionForDate: row.correction_for_date || null,
            correctionReason: row.correction_reason || '',
            calendarStart: row.calendar_start_at || null,
            calendarEnd: row.calendar_end_at || null,
            calendarDurationMinutes: this.normalizeMinutes(row.calendar_duration_minutes),
            actualDurationMinutes: this.normalizeMinutes(row.actual_duration_minutes),
            sourceEventId: row.source_event_id || null,
            orderId: row.external_order_id || row.id,
            syncStatus: row.sync_status || 'active',
            ...(row.source === MANUAL_ORDER_CANCELLATION_SOURCE ? { deletedAt: row.updated_at || row.created_at } : {}),
            lastSyncedAt: row.updated_at || row.created_at,
            version: Number(row.version) || 1
          };
        },
        applyCloudSnapshot(snapshot, options = {}) {
          if (this.cloudRestorePending && !options.force) return false;
          if (!options.commit) throw new Error('尚未建立雲端載入前的保護副本，未改動本機資料');
          const properties = ['customers', 'orders', 'prepaidLedger', 'expenses', 'inventory', 'crmNotes', 'crmFormulas', 'closeoutRecords', 'servicesConfig'];
          const previous = Object.fromEntries(properties.map(key => [key, this[key]]));
          let servicesUpdatedAt = localStorage.getItem('momo_servicesConfigUpdatedAt');
          this.cloudApplying = true;
          try {
            this.customers = (snapshot.customers || []).map(row => ({
              id: row.id,
              name: row.name,
              gender: row.gender || '女',
              mergedIntoCustomerId: row.merged_into_customer_id || null,
              archivedAt: row.archived_at || null,
              createdAt: row.created_at,
              updatedAt: row.updated_at,
              version: Number(row.version) || 1
            }));
            const customerById = new Map(this.customers.map(customer => [customer.id, customer]));
            this.orders = (snapshot.orders || []).map(row => this.cloudOrderLocalRow(row, customerById.get(row.customer_id)));
            this.prepaidLedger = (snapshot.prepaid_ledger || []).map(this.cloudPrepaidLocalRow);
            const maskedExpenses = this.pendingRowDeletionIds(this.authUser?.id, 'expenses', true);
            const expenseRows = (snapshot.expenses || []).filter(row => !maskedExpenses.has(row.id));
            this.expenses = expenseRows.map(this.cloudExpenseLocalRow);
            const localInventorySafety = Object.fromEntries((this.inventory || []).map(item => [item.id, this.inventorySafetyStock(item)]));
            const maskedInventory = this.pendingRowDeletionIds(this.authUser?.id, 'inventory', true);
            const inventoryRows = (snapshot.inventory || []).filter(row => !maskedInventory.has(row.id));
            this.inventory = inventoryRows.map(row => this.cloudInventoryLocalRow(row, localInventorySafety[row.id]));
            this.crmNotes = {};
            this.crmFormulas = {};
            (snapshot.crm_profiles || []).forEach(row => {
              this.crmNotes[row.customer_id] = row.notes || '';
              this.crmFormulas[row.customer_id] = row.formula || {};
            });
            this.closeoutRecords = Object.fromEntries((snapshot.closeouts || []).map(row => [row.closeout_date, {
              date: row.closeout_date,
              openingCash: Math.max(0, Number(row.opening_cash) || 0),
              expectedCash: Number(row.expected_cash) || 0,
              countedCash: Number(row.counted_cash) || 0,
              difference: Number(row.difference) || 0,
              cash: Number(row.cash) || 0,
              transfer: Number(row.transfer) || 0,
              prepaidOut: Number(row.prepaid_out) || 0,
              prepaidIn: Number(row.prepaid_in) || 0,
              cashPrepaidIn: Number(row.cash_prepaid_in) || 0,
              transferPrepaidIn: Number(row.transfer_prepaid_in) || 0,
              actualCashIn: Number(row.cash) + Number(row.cash_prepaid_in) || 0,
              cashExpenses: Math.max(0, Number(row.cash_expenses) || 0),
              serviceRevenue: Number(row.service_revenue) || 0,
              expenses: Number(row.expenses) || 0,
              netProfit: Number(row.net_profit) || 0,
              ordersCount: Number(row.orders_count) || 0,
              ...(row.service_orders_count !== undefined ? { serviceOrdersCount: Number(row.service_orders_count) || 0 } : {}),
              ...(row.topup_count !== undefined ? { topupCount: Number(row.topup_count) || 0 } : {}),
              note: row.note || '',
              completedAt: row.completed_at,
              version: Number(row.version) || 1
            }]));
            if ((snapshot.service_configs || []).length) {
              this.servicesConfig = snapshot.service_configs.map(row => ({
                name: row.name,
                duration: Number(row.duration_minutes) || 0,
                price: Number(row.price) || 0,
                version: Number(row.version) || 1
              }));
              const latestServiceConfigUpdate = snapshot.service_configs
                .map(row => row.updated_at)
                .filter(Boolean)
                .sort()
                .pop();
              if (latestServiceConfigUpdate && (!options.only || options.only.table === 'service_configs')) servicesUpdatedAt = latestServiceConfigUpdate;
            }
            if (options.only) {
              const { table, key } = options.only;
              const substitutions = {
                customers: ['customers'], orders: ['orders'], expenses: ['expenses'], inventory: ['inventory'],
                service_configs: ['servicesConfig'], closeouts: ['closeoutRecords'], crm_profiles: ['crmNotes', 'crmFormulas']
              }[table] || [];
              for (const field of properties) {
                if (!substitutions.includes(field)) this[field] = previous[field];
                else if (Array.isArray(previous[field])) {
                  const keyField = table === 'service_configs' ? 'name' : 'id';
                  const replacement = this[field].find(row => row[keyField] === key);
                  if (!replacement) throw new Error('雲端沒有這筆資料，未刪除本機紀錄');
                  this[field] = previous[field].map(row => row[keyField] === key ? replacement : row);
                  if (!previous[field].some(row => row[keyField] === key)) this[field].push(replacement);
                } else {
                  if (!Object.hasOwn(this[field], key)) throw new Error('雲端沒有這筆資料，未刪除本機紀錄');
                  this[field] = { ...previous[field], [key]: this[field][key] };
                }
              }
            }
            const entries = this.buildBusinessStorageEntries(servicesUpdatedAt);
            const previousBaseline = this.cloudBaseline;
            try {
              if (!options.only) this.captureCloudBaseline({ ...snapshot, expenses: expenseRows, inventory: inventoryRows });
              options.commit(entries);
            } catch (error) {
              this.cloudBaseline = previousBaseline;
              throw error;
            }
            return true;
          } catch (error) {
            Object.assign(this, previous);
            throw error;
          } finally {
            this.cloudApplying = false;
          }
        },
        async initializeCloudData(checkedSnapshot = null, { allowVerifiedStartup = false, seedStartupProof = false, readOnly = false } = {}) {
          if (!this.authUser || !this.authSession?.access_token || this.deviceRecoveryBusy || this.rowDeletionSyncing) return;
          if (this.storageRecoveryBlocked) {
            this.cloudReady = false;
            this.cloudStatus = 'error';
            this.cloudMessage = '資料回復待處理，已停止雲端載入與同步';
            return;
          }
          if (this.cloudRestorePending) {
            this.cloudReady = false;
            this.cloudMigrationNeeded = false;
            this.cloudStatus = 'restore_pending';
            this.cloudMessage = '本機還原版本已保護，雲端同步暫停；可下載 JSON，或重新載入雲端。';
            return;
          }
          this.cloudStatus = 'loading';
          this.cloudMessage = '正在檢查 Supabase 資料…';
          try {
            const owner = this.authUser.id;
            const marker = !checkedSnapshot && (allowVerifiedStartup || seedStartupProof) && this.canUseCloudStartupProof(owner)
              ? await this.readCloudChangeMarker(owner, [...Object.keys(this.versionedTableConfigs()), 'prepaid_ledger'])
              : null;
            if (this.authUser?.id !== owner) return;
            const startup = allowVerifiedStartup && !checkedSnapshot && marker !== null
              ? await this.tryVerifiedCloudStartup(owner, marker) : false;
            if (startup === true && this.canUseCloudStartupProof(owner)) {
              this.cloudReady = true;
              this.cloudMigrationNeeded = false;
              this.cloudStatus = 'synced';
              this.cloudMessage = '已確認雲端無新變更';
              this.runStartupCloudBackup();
              this.startCloudVersionPolling();
              return;
            }
            if (this.authUser?.id !== owner || this.storageRecoveryBlocked || this.cloudRestorePending || this.deviceRecoveryBusy) return;
            let snapshot = checkedSnapshot || await this.fetchCloudSnapshot();
            if (this.authUser?.id !== owner || this.storageRecoveryBlocked || this.cloudRestorePending || this.deviceRecoveryBusy) return;
            const cloudHasData = this.cloudSnapshotHasData(snapshot);
            const migratedHere = localStorage.getItem(this.cloudMigrationKey()) === '1';
            let pendingPass = null;
            if (cloudHasData && migratedHere && !readOnly && localStorage.getItem('momo_cloud_pending_write') && (!this.manualCloudMode || this.canWriteManualBatch())) {
              if (await this.resumePendingCloudEdits(owner, snapshot)) return;
              pendingPass = await this.uploadLoggedOrdinaryEdits(owner, snapshot);
              if (this.manualUpload) this.manualUpload.count += pendingPass.uploaded;
              if (pendingPass.uploaded) {
                if (this.authUser?.id !== owner) return;
                this.queueCloudBackup();
                snapshot = await this.fetchCloudSnapshot();
                if (this.authUser?.id !== owner || this.storageRecoveryBlocked || this.cloudRestorePending || this.deviceRecoveryBusy) return;
              }
            }
            if (this.manualCloudMode && cloudHasData && migratedHere && !this.manualUpload && this.cloudPendingWrite) {
              await this.receiveIndependentCloudRows(owner, snapshot);
              this.startCloudVersionPolling();
            }
            if (cloudHasData && (this.manualCloudMode && !this.manualUpload && this.cloudPendingWrite || this.findCloudReceiveConflict(snapshot, migratedHere && !this.cloudPendingWrite
              && startup !== 'review_local' && !localStorage.getItem('momo_cloud_pending_write'), pendingPass?.baseline))) {
              this.setCloudReceiveReview(snapshot, pendingPass || (this.manualCloudMode && this.cloudPendingWrite ? { conflicts: [], waitingForUpload: migratedHere && !this.manualUpload } : null));
              return;
            }
            this.cloudReceiveReview = null;
            if (cloudHasData) {
              const pendingAtComparison = localStorage.getItem('momo_cloud_pending_write');
              if (!migratedHere && this.hasMeaningfulLocalData()) await this.createPreCloudBackup();
              if (localStorage.getItem('momo_cloud_pending_write') !== pendingAtComparison) {
                this.setCloudReceiveReview(snapshot);
                return;
              }
              const establishAt = new Date().toISOString();
              if (!await this.receiveCloudSnapshot(snapshot, { owner, establishAt })) return;
              this.cloudReady = true;
              this.cloudMigrationNeeded = false;
              this.cloudStatus = 'synced';
              this.cloudLastSync = establishAt;
              this.cloudMessage = `雲端資料已載入 · ${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`;
              this.runIntegrityCheck(false);
              this.runStartupCloudBackup();
              this.startCloudVersionPolling();
              if (marker !== null) {
                this.cloudMarkerCheckpoint = { owner, marker, checkedAt: Date.now() };
                this.saveCloudStartupProof(owner, marker);
              } else this.saveCloudResumeCheckpoint(owner);
              return;
            }

            this.cloudMigrationNeeded = this.hasMeaningfulLocalData();
            this.cloudReady = false;
            this.cloudStatus = this.cloudMigrationNeeded ? 'migration' : 'synced';
            this.cloudMessage = this.cloudMigrationNeeded
              ? 'Supabase 尚無資料，請執行首次搬移'
              : '雲端已連接；新增或匯入資料後需確認首次搬移';
          } catch (error) {
            console.error('Cloud initialization failed:', error);
            this.cloudReady = false;
            this.cloudStatus = 'error';
            this.cloudMessage = '雲端載入失敗，仍使用本機資料';
            this.recordCloudSyncFailure('初始載入雲端資料', error);
            this.scheduleDeviceCloudRetry();
            this.showToast(`雲端載入失敗：${error.message}`, 'error', 7000);
          }
        },
        buildCloudPayloads() {
          const ownerId = this.authUser.id;
          const now = new Date().toISOString();
          const customerIds = new Set(this.customers.map(customer => customer.id));
          return {
            customers: this.customers
              .filter(customer => customer.id && customer.name)
              .sort((a, b) => Number(Boolean(a.mergedIntoCustomerId)) - Number(Boolean(b.mergedIntoCustomerId)))
              .map(customer => ({
              id: customer.id,
              owner_id: ownerId,
              name: customer.name,
              gender: customer.gender || '女',
              merged_into_customer_id: customer.mergedIntoCustomerId || null,
              archived_at: customer.archivedAt || null,
              created_at: customer.createdAt || now,
              updated_at: customer.updatedAt || now
            })),
            orders: this.orders.filter(order => order.id && (customerIds.has(order.customerId) || (!order.customerId && MomoCore.isDirectPayment(order.paymentMethod) && order.customerName?.trim()))).map(order => {
              const correctionSlip = this.isCorrectionSlip(order);
              const amount = correctionSlip
                ? Math.round(Number(order.amount) || 0)
                : Math.max(0, Math.round(Number(order.amount) || 0));
              let paymentMethod = order.paymentMethod || '現金';
              let cashAmount = paymentMethod === '現金＋儲值扣款' ? Math.round(Number(order.cashAmount) || 0) : null;
              if (!correctionSlip && paymentMethod === '現金＋儲值扣款' && cashAmount <= 0) {
                paymentMethod = '儲值扣款';
                cashAmount = null;
              } else if (!correctionSlip && paymentMethod === '現金＋儲值扣款' && cashAmount >= amount) {
                paymentMethod = '現金';
                cashAmount = null;
              }
              return {
                id: order.id,
                owner_id: ownerId,
                customer_id: order.customerId || null,
                customer_name_snapshot: order.customerId ? null : order.customerName.trim(),
                order_date: order.date,
                service_name: order.serviceName || '',
                category: order.category || null,
                amount,
                payment_method: paymentMethod,
                cash_amount: cashAmount,
                ...(this.cloudTopupChannelSupported ? { topup_channel: paymentMethod === '儲值進帳' ? this.getTopupChannel(order) : null } : {}),
                ...(this.cloudCorrectionSlipSupported ? {
                  correction_slip: correctionSlip,
                  correction_for_order_id: order.correctionForOrderId || null,
                  correction_for_date: order.correctionForDate || null,
                  correction_reason: order.correctionReason || null
                } : {}),
                ...(this.cloudActualTimeSupported ? {
                  actual_duration_minutes: this.normalizeMinutes(order.actualDurationMinutes),
                  calendar_duration_minutes: this.normalizeMinutes(order.calendarDurationMinutes),
                  calendar_start_at: order.calendarStart || null,
                  calendar_end_at: order.calendarEnd || null
                } : {}),
                source: order.deletedAt && order.syncStatus === 'cancelled' ? MANUAL_ORDER_CANCELLATION_SOURCE
                  : order.sourceEventId ? 'google_calendar' : (correctionSlip ? 'correction_slip' : 'manual'),
                source_event_id: order.sourceEventId || null,
                external_order_id: order.orderId || null,
                sync_status: order.syncStatus || 'active',
                created_at: order.createdAt || order.lastSyncedAt || now,
                updated_at: order.updatedAt || order.lastSyncedAt || now
              };
            }),
            prepaid_ledger: this.prepaidLedger.filter(entry => entry.id && customerIds.has(entry.customerId) && Number(entry.signedAmount)).map(entry => ({
              id: entry.id,
              owner_id: ownerId,
              customer_id: entry.customerId,
              signed_amount: Math.round(Number(entry.signedAmount)),
              kind: entry.kind || (Number(entry.signedAmount) > 0 ? 'topup' : 'debit'),
              bucket: entry.bucket || (Number(entry.signedAmount) > 0 ? 'topup' : 'debit'),
              effective_date: entry.date,
              source_order_id: entry.sourceOrderId || null,
              service_name: entry.serviceName || null,
              payment_method: entry.paymentMethod || null,
              note: entry.note || '',
              reversal_of_entry_id: entry.reversalOfEntryId || null,
              transfer_group_id: entry.transferGroupId || null,
              system_managed: Boolean(entry.systemManaged),
              customer_name_snapshot: entry.customerNameSnapshot || this.customerMap[entry.customerId]?.name || '未知顧客',
              created_at: entry.createdAt || now
            })),
            expenses: this.expenses.filter(expense => expense.id && expense.date).map(expense => ({
              id: expense.id,
              owner_id: ownerId,
              expense_date: expense.date,
              category: expense.category || '其他',
              amount: Math.max(0, Math.round(Number(expense.amount) || 0)),
              ...(this.cloudExpensePaymentSupported ? {
                payment_method: MomoCore.normalizeExpensePaymentMethod(expense.paymentMethod)
              } : {}),
              notes: expense.notes || '',
              created_at: expense.createdAt || now,
              updated_at: now
            })),
            inventory: this.inventory.filter(item => item.id && item.name).map(item => ({
              id: item.id,
              owner_id: ownerId,
              name: item.name,
              stock: Math.max(0, Math.round(Number(item.stock) || 0)),
              notes: item.notes || '',
              created_at: item.createdAt || now,
              updated_at: now
            })),
            crm_profiles: this.customers.map(customer => ({
              customer_id: customer.id,
              owner_id: ownerId,
              notes: this.crmNotes[customer.id] || '',
              formula: this.crmFormulas[customer.id] || {},
              updated_at: now
            })),
            closeouts: Object.values(this.closeoutRecords || {}).filter(record => record?.date).map(record => ({
              owner_id: ownerId,
              closeout_date: record.date,
              ...(this.cloudCloseoutCashFlowSupported ? {
                opening_cash: Math.max(0, Math.round(Number(record.openingCash) || 0)),
                cash_expenses: Math.max(0, Math.round(Number(record.cashExpenses) || 0))
              } : {}),
              expected_cash: Math.round(Number(record.expectedCash) || 0),
              counted_cash: Math.round(Number(record.countedCash) || 0),
              difference: Math.round(Number(record.difference) || 0),
              ...(this.cloudCloseoutBreakdownSupported ? {
                cash: Math.round(Number(record.cash) || 0),
                transfer: Math.round(Number(record.transfer) || 0),
                prepaid_out: Math.round(Number(record.prepaidOut) || 0),
                prepaid_in: Math.round(Number(record.prepaidIn) || 0),
                cash_prepaid_in: Math.round(Number(record.cashPrepaidIn) || 0),
                transfer_prepaid_in: Math.round(Number(record.transferPrepaidIn) || 0),
                net_profit: Math.round(Number(record.netProfit) || 0),
                orders_count: Math.max(0, Math.round(Number(record.ordersCount) || 0))
              } : {}),
              ...(this.cloudCloseoutCountSupported ? {
                service_orders_count: Math.max(0, Math.round(Number(record.serviceOrdersCount) || 0)),
                topup_count: Math.max(0, Math.round(Number(record.topupCount) || 0))
              } : {}),
              service_revenue: Math.round(Number(record.serviceRevenue) || 0),
              expenses: Math.round(Number(record.expenses) || 0),
              note: record.note || '',
              completed_at: record.completedAt || now
            })),
            service_configs: this.servicesConfig.filter(service => service.name).map(service => ({
              owner_id: ownerId,
              name: service.name,
              duration_minutes: Math.max(1, Math.round(Number(service.duration) || 1)),
              price: Math.max(0, Math.round(Number(service.price) || 0)),
              updated_at: now
            }))
          };
        },
        async upsertCloudRows(table, rows, conflict, ignoreDuplicates = false, orderIds = null) {
          if (!rows.length) return;
          // Historical order-linked reversals can predate the reversal-reference
          // constraint. BEFORE INSERT runs even for ON CONFLICT DO NOTHING.
          // Never rewrite or invent a reference: skip only verified stored copies.
          const detached = table === 'prepaid_ledger' && orderIds ? this.cloudDetachedPrepaidIds(rows, orderIds) : new Set();
          const needsStoredCopy = row => detached.has(row.id) || (row.kind === 'reversal' && row.source_order_id && !row.reversal_of_entry_id);
          if (table === 'prepaid_ledger' && ignoreDuplicates && rows.some(needsStoredCopy)) {
            const stored = new Map((await this.fetchCloudRows(table)).map(row => [row.id, row]));
            rows = rows.filter(row => {
              if (!needsStoredCopy(row)) return true;
              const original = stored.get(row.id);
              if (!original || original.owner_id !== row.owner_id || this.cloudFingerprint(original) !== this.cloudFingerprint(row))
                throw new Error('歷史儲值分錄與雲端不一致；未覆寫原分錄');
              return false;
            });
          }
          const batchSize = 200;
          let batches = [];
          if (table === 'prepaid_ledger') {
            // DB 的 deferred transfer constraint 要求同一轉移組在同一 transaction。
            // 同時先送原分錄再送 reversal，避免 BEFORE INSERT 找不到原分錄。
            batches = MomoCore.buildPrepaidLedgerUploadBatches(rows, batchSize);
          } else {
            for (let offset = 0; offset < rows.length; offset += batchSize) {
              batches.push(rows.slice(offset, offset + batchSize));
            }
          }
          for (const batch of batches) {
            await this.cloudRequest(table, {
              method: 'POST',
              query: `on_conflict=${encodeURIComponent(conflict)}`,
              body: batch,
              prefer: `${ignoreDuplicates ? 'resolution=ignore-duplicates' : 'resolution=merge-duplicates'},return=minimal`
            });
          }
        },
        async pushCloudSnapshot(initialMigration = false, { resumeRows = null, checkpoint = true, orderDeletionLedger = null } = {}) {
          if (this.manualCloudMode && !this.canWriteManualBatch()) return false;
          if (!this.authUser || !this.authSession?.access_token) return false;
          const owner = this.authUser.id;
          if (this.storageRecoveryBlocked || this.cloudRestorePending || this.deviceRecoveryBusy) return false;
          if (!initialMigration && (!this.cloudReady || this.cloudApplying)) return false;
          if (!initialMigration && this.cloudConflict) return false;
          if (this.cloudSyncInFlight) {
            this.cloudSyncPending = true;
            return false;
          }
          this.cloudSyncInFlight = true;
          const pendingAtStart = this.cloudPendingWrite;
          const storedPendingAtStart = localStorage.getItem('momo_cloud_pending_write');
          this.cloudStatus = 'syncing';
          this.cloudMessage = initialMigration ? '正在搬移本機資料到 Supabase…' : '正在同步雲端資料…';
          try {
            let changed = initialMigration;
            const payloads = this.buildCloudPayloads();
            if (initialMigration) {
              const existing = await this.fetchCloudSnapshot();
              if (this.cloudSnapshotHasData(existing)) {
                await this.initializeCloudData(existing);
                return false;
              }
              await this.upsertCloudRows('customers', payloads.customers, 'id', true);
              await this.upsertCloudRows('orders', payloads.orders, 'id', true);
              await this.upsertCloudRows('prepaid_ledger', payloads.prepaid_ledger, 'id', true, new Set(payloads.orders.map(row => row.id)));
              await this.upsertCloudRows('expenses', payloads.expenses, 'id', true);
              await this.upsertCloudRows('inventory', payloads.inventory, 'id', true);
              await this.upsertCloudRows('crm_profiles', payloads.crm_profiles, 'customer_id', true);
              await this.upsertCloudRows('closeouts', payloads.closeouts, 'owner_id,closeout_date', true);
              await this.upsertCloudRows('service_configs', payloads.service_configs, 'owner_id,name', true);
            } else {
              const count = await this.syncVersionedChanges(payloads, resumeRows, orderDeletionLedger);
              changed = count > 0;
            }
            if (this.authUser?.id !== owner) return false;
            this.cloudReady = !resumeRows;
            this.cloudMigrationNeeded = false;
            this.cloudStatus = resumeRows ? 'reconciling' : 'synced';
            const uploadSettled = this.cloudPendingWrite === pendingAtStart && localStorage.getItem('momo_cloud_pending_write') === storedPendingAtStart;
            // Keep the last verified baseline address during a resumed upload until the fresh pull commits.
            if (!resumeRows && uploadSettled) this.cloudLastSync = new Date().toISOString();
            try {
              localStorage.setItem(this.cloudMigrationKey(), '1');
              if (!resumeRows && uploadSettled) localStorage.setItem('momo_cloud_last_sync', this.cloudLastSync);
            } catch (_) {}
            this.cloudMessage = resumeRows ? '正在核對已上傳的資料…'
              : `雲端已同步 · ${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`;
            // A confirmed backup is not part of acknowledging the accounting write.
            if (uploadSettled) {
              try { this.clearCloudPendingWrite(); }
              catch (_) { console.warn('Cloud upload confirmed; pending marker could not be cleared'); }
            }
            this.cloudUploadRetryCount = 0;
            if (checkpoint && !initialMigration) this.saveCloudResumeCheckpoint(owner);
            if (changed || pendingAtStart) this.queueCloudBackup();
            return true;
          } catch (error) {
            console.error('Cloud sync failed:', error);
            this.recordCloudSyncFailure('寫入雲端資料', error, {
              initialMigration: Boolean(initialMigration),
              versionConflict: error.code === 'VERSION_CONFLICT'
            });
            if (error.code === 'VERSION_CONFLICT') {
              this.cloudConflict = error.conflict;
              this.cloudStatus = 'conflict';
              this.cloudMessage = '僅這一筆需要核對，其他可安全上傳的業績、支出和庫存已處理';
              this.showToast('另一台裝置也修改了這一筆，請確認要用哪個版本', 'error', 8000);
            } else {
              this.cloudStatus = 'error';
              this.cloudMessage = '雲端同步失敗，本機資料已保留';
              this.showToast(`雲端同步失敗：${error.message}`, 'error', 7000);
            }
            return false;
          } finally {
            this.cloudSyncInFlight = false;
            if (this.cloudSyncPending) {
              const shouldRetry = !this.cloudConflict && !resumeRows;
              this.cloudSyncPending = false;
              if (shouldRetry) this.queueCloudSync(300);
            }
            if (!resumeRows && this.cloudStatus === 'error') this.scheduleDeviceCloudRetry();
            this.scheduleCloudBackupWork();
          }
        },
        retryDeviceCloudSync() {
          if (this.manualCloudMode) return this.checkRemoteVersions();
          if (!this.cloudPendingWrite || !this.authUser || !this.online || this.cloudConflict || this.storageRecoveryBlocked
            || this.cloudRestorePending || this.deviceRecoveryBusy || this.cloudSyncInFlight || this.cloudStatus === 'loading') return;
          if (this.cloudPendingWrite.ownerId && this.cloudPendingWrite.ownerId !== this.authUser.id) return;
          if (this.cloudUploadRetryTimer) clearTimeout(this.cloudUploadRetryTimer);
          this.cloudUploadRetryTimer = null;
          if (this.cloudReady && !this.cloudReceiveReview) return this.queueCloudSync(500, { pendingStored: true });
          return this.initializeCloudData();
        },
        canWriteManualBatch() {
          const batch = this.manualUpload;
          return Boolean(batch && batch.owner === this.authUser?.id && this.online && !this.storageRecoveryBlocked && !this.cloudRestorePending &&
            batch.marker === localStorage.getItem('momo_cloud_pending_write'));
        },
        async withManualUpload(work) {
          if (!this.manualCloudMode) return work();
          if (this.manualUpload || !this.online || !this.authUser?.id || !this.authSession?.access_token || this.cloudRestorePending || this.storageRecoveryBlocked) return false;
          this.manualUpload = { owner: this.authUser.id, marker: localStorage.getItem('momo_cloud_pending_write'),
            deletes: new Set(this.readRowDeletionQueue().map(row=>JSON.stringify(row))), count: 0 };
          try {
            return await work();
          } finally {
            if (this.manualUpload.count) {
              const receipt = { owner:this.manualUpload.owner, count: this.manualUpload.count, at: new Date().toISOString() };
              this.manualUploadReceipt = receipt;
              try { localStorage.setItem(`momo_manual_upload_receipt_${receipt.owner}`, JSON.stringify(receipt)); } catch (_) {}
            }
            this.manualUpload = null;
          }
        },
        async uploadDeviceChanges() {
          if (!this.manualChangesPending || this.uploadBusy || !this.online || this.uploadBlocked || this.deletionReviewTab || this.cloudReceiveReview?.pendingConflict) return;
          if (!this.authUser) { this.showAuthSheet = true; return; }
          if (!this.authSession?.access_token) { this.showAuthSheet = true; return; }
          const priorReceipt = this.manualUploadReceipt;
          if (this.cloudPendingWrite?.ownerId && this.cloudPendingWrite.ownerId !== this.authUser.id) {
            this.showToast('這批修改屬於另一個登入帳號，本機資料已保留。', 'warning');
            return;
          }
          await this.withManualUpload(async () => {
            await this.flushRowDeletionQueue();
            await this.uploadCloseoutUnlocks();
            if (!this.cloudPendingWrite || !this.canWriteManualBatch()) return;
            if (this.cloudReady && !this.cloudReceiveReview) await this.pushCloudSnapshot();
            else await this.initializeCloudData();
          }).catch(error => {
            this.showToast(error.message || '上傳未完成，本機資料保留', 'error');
            return false;
          }).then(result => {
            if (result === false || this.cloudConflict || this.cloudReceiveReview?.pendingConflict) return;
            const receipt = this.manualUploadReceipt;
            if (this.manualChangesPending || this.cloudReceiveReview || this.cloudStatus === 'error') {
              this.showToast(this.safetySyncLine || '尚未全部上傳，請查看資料安全', 'warning');
            } else if (receipt && receipt !== priorReceipt && receipt.owner === this.authUser?.id) {
              const time = new Date(receipt.at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
              this.showToast(`已上傳 ${time} · 雲端確認 ${receipt.count} 筆`);
            } else if (this.cloudReady && this.cloudStatus === 'synced') {
              this.showToast('已核對，雲端資料一致');
            }
          });
        },
        async uploadCloseoutUnlocks() {
          const owner = this.authUser?.id;
          for (const row of this.pendingCloseoutUnlocks.filter(item => item.owner === owner)) {
            if (!this.canWriteManualBatch()) return;
            if (this.isDateLocked(row.date)) throw new Error('本機仍有同日鎖帳，未刪除雲端紀錄。');
            const cloud = await this.fetchCurrentCloudRow('closeouts', { closeout_date: row.date });
            if (cloud) {
              if (cloud.owner_id !== owner || Number(cloud.version) !== row.version) throw new Error('另一台修改了此日期的鎖帳紀錄，沒有覆蓋。');
              const deleted = await this.cloudRequest('closeouts', { method:'DELETE', prefer:'return=representation',
                query:`owner_id=eq.${encodeURIComponent(owner)}&closeout_date=eq.${encodeURIComponent(row.date)}&version=eq.${row.version}` });
              if (!Array.isArray(deleted) || !deleted.some(item=>item.owner_id===owner && item.closeout_date===row.date)) throw new Error('雲端尚未確認解鎖，請重新上傳。');
              this.manualUpload.count++;
            }
            if (!this.canWriteManualBatch()) return;
            const next = this.pendingCloseoutUnlocks.filter(item=>item.owner!==owner || item.date!==row.date);
            this.writeLocalStorageAtomically([['momo_pending_closeout_unlocks', next.length ? JSON.stringify(next) : null]]);
            this.pendingCloseoutUnlocks = next;
            if (this.cloudBaseline.closeouts) delete this.cloudBaseline.closeouts[row.date];
          }
        },
        scheduleDeviceCloudRetry() {
          if (this.manualCloudMode) return;
          if (!this.cloudPendingWrite || !this.online || this.cloudConflict || this.cloudSyncTimer
            || this.cloudUploadRetryTimer || this.cloudUploadRetryCount >= 3) return;
          const delay = [15000, 60000, 180000][this.cloudUploadRetryCount++];
          const owner = this.authUser?.id;
          this.cloudUploadRetryTimer = setTimeout(() => {
            this.cloudUploadRetryTimer = null;
            if (owner !== this.authUser?.id) return;
            this.retryDeviceCloudSync();
          }, delay);
        },
        queueCloudSync(delay = 1200, options = {}) {
          if (this.storageRecoveryBlocked || this.cloudRestorePending) return;
          if (!options.pendingStored) this.markCloudPendingWrite('local_change');
          if (this.manualCloudMode && (this.cloudLastSync || this.cloudReceiveReview || this.cloudReady || !this.authUser)) return;
          if (this.cloudApplying || !this.authUser) return;
          if (!this.online || this.cloudConflict || this.cloudStatus === 'loading' || this.deviceRecoveryBusy) return;
          if (this.cloudPendingWrite && (this.cloudReceiveReview || (!this.cloudReady && this.cloudLastSync
            && localStorage.getItem(this.cloudMigrationKey()) === '1'))) {
            if (this.cloudSyncTimer) clearTimeout(this.cloudSyncTimer);
            this.cloudSyncTimer = setTimeout(() => {
              this.cloudSyncTimer = null;
              this.retryDeviceCloudSync();
            }, delay);
            return;
          }
          if (!this.cloudReady) {
            if (this.hasMeaningfulLocalData()) {
              this.cloudMigrationNeeded = true;
              this.cloudStatus = 'migration';
              this.cloudMessage = '本機已有資料，請確認首次搬移到 Supabase';
            }
            return;
          }
          if (this.cloudSyncTimer) clearTimeout(this.cloudSyncTimer);
          this.cloudSyncTimer = setTimeout(() => {
            this.cloudSyncTimer = null;
            this.pushCloudSnapshot();
          }, delay);
        },
        assertCloudDeleteReady() {
          if (this.cloudLastSync && (!this.cloudReady || !this.authUser)) {
            this.showToast('此裝置曾同步雲端；請先恢復登入與連線，再執行刪除，避免資料之後復活', 'error', 9000);
            return false;
          }
          return true;
        },
        async deleteCloudRecord(table, column, value) {
          if (!this.cloudReady || !this.authUser || !value) return false;
          try {
            const config = this.versionedTableConfigs()[table];
            const key = String(value);
            const baseline = this.cloudBaseline[table]?.[key];
            const filters = [
              `${encodeURIComponent(column)}=eq.${encodeURIComponent(value)}`,
              `owner_id=eq.${encodeURIComponent(this.authUser.id)}`
            ];
            if (baseline) filters.push(`version=eq.${baseline.version}`);
            const rows = await this.cloudRequest(table, {
              method: 'DELETE',
              query: filters.join('&'),
              prefer: 'return=representation'
            });
            if (baseline && (!Array.isArray(rows) || !rows.length)) {
              const payload = baseline.keyPayload || { [column]: value };
              const cloudRow = await this.fetchCurrentCloudRow(table, payload);
              const error = this.makeVersionConflict(table, payload, cloudRow, 'delete');
              this.cloudConflict = error.conflict;
              this.cloudStatus = 'conflict';
              this.cloudMessage = '刪除前偵測到其他裝置修改，請選擇版本';
              return false;
            }
            if (this.cloudBaseline[table]) delete this.cloudBaseline[table][key];
            return true;
          } catch (error) {
            console.error(`Cloud delete failed for ${table}:`, error);
            this.cloudStatus = 'error';
            this.cloudMessage = '雲端刪除失敗，請稍後重新同步';
            this.recordCloudSyncFailure('刪除雲端資料', error, { table });
            return false;
          }
        },
        async openCloudReceiveConflict() {
          const owner = this.authUser?.id;
          if (!owner || this.cloudStatus === 'syncing' || this.cloudRestorePending || this.storageRecoveryBlocked) return;
          try {
            if (this.cloudReceiveReview?.pendingChecked) {
              const proposal = this.cloudReceiveReview.pendingConflict;
              if (proposal) this.cloudConflict = proposal;
              // Do not promote unverified drift into an overwrite choice.
              return;
            }
            const snapshot = await this.fetchCloudSnapshot();
            if (this.authUser?.id !== owner || this.cloudRestorePending || this.storageRecoveryBlocked) return;
            const conflict = this.findCloudReceiveConflict(snapshot);
            if (!conflict) {
              await this.initializeCloudData(snapshot);
              return;
            }
            if (!conflict.table) {
              this.showToast('本機有無法比對的資料，兩邊都已保留。請先下載本機備份檔再檢查。', 'warning', 8000);
              return;
            }
            this.cloudConflict = conflict;
          } catch (error) {
            this.showToast('現在無法讀取雲端差異，本機資料未變更。', 'error');
          }
        },
        localCloudReviewKeys(prefix = CLOUD_REVIEW_PREFIX) {
          const keys = [];
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key?.startsWith(prefix)) keys.push(key);
          }
          return keys;
        },
        cloudReviewStore(mode, operation) {
          return this.withDeviceStores('momohair-cloud-reviews', ['records'], mode,
            tx => operation(tx.objectStore('records')));
        },
        async archiveCloudReview(id, json) {
          await this.cloudReviewStore('readwrite', store => store.put({ id, json }));
          const verified = await this.cloudReviewStore('readonly', store => store.get(id));
          if (verified?.id !== id || verified.json !== json) throw new Error('差異備查副本未能完整驗證');
        },
        async archiveLegacyCloudReviews() {
          let keys;
          try { keys = this.localCloudReviewKeys(); } catch (_) { return; }
          for (const key of keys) {
            try {
              const json = localStorage.getItem(key);
              const row = safeParse(json, null);
              if (!row || typeof row !== 'object' || !Object.hasOwn(row, 'localRow') || !Object.hasOwn(row, 'cloudRow')) continue;
              await this.archiveCloudReview(key, json);
              if (localStorage.getItem(key) === json) localStorage.removeItem(key);
            } catch (_) { /* The original stays readable if the verified move fails. */ }
          }
        },
        async downloadCloudReviewHistory() {
          const owner = this.authUser?.id;
          if (!owner) return;
          const prefix = `${CLOUD_REVIEW_PREFIX}${owner}_`;
          const keyed = new Map();
          try {
            const found = await this.cloudReviewStore('readonly', store => store.getAll(IDBKeyRange.bound(prefix, prefix + '\uffff')));
            found.forEach(record => keyed.set(record.id, safeParse(record.json, null)));
          } catch (_) { /* Existing LocalStorage history remains downloadable. */ }
          if (this.authUser?.id !== owner) return;
          this.localCloudReviewKeys(prefix).forEach(key => keyed.set(key, safeParse(localStorage.getItem(key), null)));
          const rows = [...keyed.values()].filter(Boolean);
          if (!rows.length) {
            this.showToast('這台裝置尚無已確認的差異紀錄', 'info');
            return;
          }
          const url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }));
          const link = document.createElement('a');
          link.href = url;
          link.download = 'MOMO_同步差異備查.json';
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        },
        canResolveCloudConflict(conflict, side) {
          if (!conflict?.table || ['delete', 'protected'].includes(conflict.operation) || conflict.table === 'prepaid_ledger') return false;
          if (side === 'cloud' && !conflict.cloudRow) return false;
          if (conflict.table === 'orders') {
            if (![conflict.localPayload, conflict.cloudRow].filter(Boolean).every(row =>
              MomoCore.isDirectPayment(row.payment_method) && !row.correction_slip && row.sync_status !== 'cancelled')) return false;
          }
          return true;
        },
        async deferCloudConflict() {
          const owner = this.authUser?.id;
          const conflict = this.cloudConflict;
          try {
            if (!this.cloudReceiveReview) {
              const snapshot = await this.fetchCloudSnapshot();
              if (this.authUser?.id !== owner || this.cloudConflict !== conflict) return;
              this.setCloudReceiveReview(snapshot, conflict?.operation === 'update' ? { conflicts: [conflict] } : null);
            }
            this.cloudConflict = null;
          } catch (error) {
            this.showToast('無法更新雲端預覽；未改動帳目。', 'error');
          }
        },
        useCloudConflictVersion() {
          return this.confirmCloudConflictChoice('cloud');
        },
        keepLocalConflictVersion() {
          return this.confirmCloudConflictChoice('local');
        },
        confirmCloudConflictChoice(side) {
          const conflict = this.cloudConflict;
          if (!this.canResolveCloudConflict(conflict, side)) return;
          const label = side === 'cloud' ? '採用雲端這一筆' : conflict.cloudRow ? '用這台的版本覆蓋雲端這一筆' : '將這一筆新增到雲端';
          this.showConfirm(`只處理「${this.cloudConflictSummaryText(conflict)}」。會先保留這一筆的兩個版本，不會刪除紀錄或修改其他筆。`,
            () => this.withManualUpload(() => this.resolveSingleCloudConflict(conflict, side)),
            { title: label, tone: 'warning', confirmLabel: '確認，只處理這筆' });
        },
        async resolveSingleCloudConflict(conflict, side) {
          if (!this.authUser || !this.canResolveCloudConflict(conflict, side) || this.cloudSyncInFlight) return false;
          const { table, key } = conflict;
          const config = this.versionedTableConfigs()[table];
          this.clearQueuedCloudSync();
          this.cloudStatus = 'syncing';
          try {
            const owner = this.authUser.id;
            const snapshot = await this.fetchCloudSnapshot();
            if (this.authUser?.id !== owner || this.cloudRestorePending || this.storageRecoveryBlocked)
              throw new Error('裝置的登入或資料保護狀態已改變，未套用差異。');
            const localRow = (this.buildCloudPayloads()[table] || []).find(row => this.cloudRowKey(table, row) === key);
            const current = (snapshot[table] || []).find(row => this.cloudRowKey(table, row) === key);
            if (!localRow || !this.comparableCloudRow(table, conflict.localPayload, localRow)
                || Boolean(conflict.cloudRow) !== Boolean(current)
                || (current && (!this.comparableCloudRow(table, conflict.cloudRow, current) || current.version !== conflict.cloudRow.version))) {
              if (localRow) this.cloudConflict = this.makeVersionConflict(table, localRow, current || null, current ? 'review' : 'local_only').conflict;
              throw new Error('這一筆的版本已更新，請再比對一次。');
            }
            const archiveKey = `${CLOUD_REVIEW_PREFIX}${owner}_${this.generateStableId('row')}`;
            await this.archiveCloudReview(archiveKey, JSON.stringify({ table, key, localRow, cloudRow: current || null, at: new Date().toISOString() }));
            if (this.authUser?.id !== owner || this.cloudRestorePending || this.storageRecoveryBlocked)
              throw new Error('登入或資料保護狀態已變更，未套用差異。');
            const latestLocal = (this.buildCloudPayloads()[table] || []).find(row => this.cloudRowKey(table, row) === key);
            if (!this.comparableCloudRow(table, localRow, latestLocal)) throw new Error('差異已變動，未套用修改。');
            if (side === 'cloud') {
              if (table === 'orders' && (this.prepaidLedger.some(row => row.sourceOrderId === localRow.id)
                  || (snapshot.prepaid_ledger || []).some(row => row.source_order_id === current.id))) {
                throw new Error('這筆訂單有儲值分錄，需一起對帳；原始紀錄未修改。');
              }
              if (table === 'orders' && current.customer_id && !this.rawCustomerMap[current.customer_id]) {
                throw new Error('請先核對這筆訂單對應的顧客資料。');
              }
              if (!await this.receiveCloudSnapshot(snapshot, { owner, only: conflict })) return false;
            } else {
              const dateField = { orders: 'order_date', expenses: 'expense_date' }[table];
              if (dateField && [localRow, current].filter(Boolean).some(row => this.isDateLocked(row[dateField]) ||
                (snapshot.closeouts || []).some(lock => lock.closeout_date === row[dateField]))) {
                throw new Error('這一筆的日期已鎖帳，沒有覆蓋雲端。');
              }
              if (table === 'orders' && (this.prepaidLedger.some(row => row.sourceOrderId === localRow.id)
                  || (snapshot.prepaid_ledger || []).some(row => row.source_order_id === localRow.id))) {
                throw new Error('這筆訂單有儲值分錄，不能單獨上傳。');
              }
              if (table === 'orders' && !current && localRow.external_order_id && snapshot.orders.some(row =>
                String(row.external_order_id || '').toLowerCase() === String(localRow.external_order_id).toLowerCase())) {
                throw new Error('相同的 Order ID 已在雲端，未新增重複業績。');
              }
              let written;
              if (current) {
                const filters = [`owner_id=eq.${encodeURIComponent(owner)}`, `version=eq.${Number(current.version)}`];
                for (const field of config.keys) filters.push(`${field}=eq.${encodeURIComponent(localRow[field])}`);
                written = await this.cloudRequest(table, {
                  method: 'PATCH', query: filters.join('&'), body: this.editableCloudBody(config, localRow), prefer: 'return=representation'
                });
              } else {
                written = await this.cloudRequest(table, {
                  method: 'POST', query: `on_conflict=${encodeURIComponent(config.conflict)}`,
                  body: [{ ...localRow, version: 1 }], prefer: 'resolution=ignore-duplicates,return=representation'
                });
              }
              if (!Array.isArray(written) || !written.length) throw new Error('雲端版本變動，這筆未寫入，請重新比對。');
            }
            this.cloudConflict = null;
            if (side === 'local' && this.manualUpload) this.manualUpload.count++;
            await this.initializeCloudData(null, { readOnly: this.manualCloudMode });
            return true;
          } catch (error) {
            this.cloudStatus = 'conflict';
            this.showToast(error.message || '無法處理這筆差異，請重試。', 'error', 8000);
            return false;
          }
        },
        async migrateLocalDataToSupabase() {
          if (this.storageRecoveryBlocked || !this.cloudMigrationNeeded || this.cloudStatus === 'syncing') return;
          const success = await this.withManualUpload(() => this.pushCloudSnapshot(true));
          if (success) {
            try {
              const owner = this.authUser?.id;
              const snapshot = await this.fetchCloudSnapshot();
              if (owner !== this.authUser?.id) return;
              if (!this.canReceiveExistingCloud(snapshot)) {
                this.setCloudReceiveReview(snapshot);
                this.showToast('雲端與本機有不同資料，已保留兩邊', 'info');
                return;
              }
              if (!await this.receiveCloudSnapshot(snapshot, { owner })) return;
              this.startCloudVersionPolling();
            } catch (error) {
              console.warn('Post-migration reload skipped:', error);
            }
            this.showToast('本機與雲端資料已安全合併', 'success', 6000);
          }
          else if (!this.cloudReceiveReview && !this.cloudReady) this.cloudMigrationNeeded = true;
        },
        async reloadCloudData(force = false) {
          if (this.deviceRecoveryBusy || this.rowDeletionSyncing) return false;
          if (this.storageRecoveryBlocked) {
            this.showToast('資料回復尚未完成，已阻止載入雲端覆蓋本機', 'error', 8000);
            return false;
          }
          if (this.cloudStatus === 'loading' || this.cloudStatus === 'syncing') return;
          if (this.cloudRestorePending) {
            this.requestCloudDeviceReplace();
            return;
          }
          if (!this.authSession?.access_token) {
            this.showAuthSheet = true;
            this.showToast('請先登入雲端帳號，再載入雲端資料', 'error', 5000);
            return;
          }
          if (!this.authUser) {
            const restored = await this.restoreSupabaseSession();
            if (!restored || !this.authUser) {
              this.showAuthSheet = true;
              this.showToast('登入狀態已過期，請重新登入後載入雲端資料', 'error', 5000);
              return;
            }
          }
          if (!force && !this.cloudReady) return;
          this.cloudStatus = 'loading';
          this.cloudMessage = '正在重新載入雲端資料…';
          try {
            await this.restoreSupabaseSession();
            const owner = this.authUser?.id;
            const snapshot = await this.fetchCloudSnapshot();
            const established = localStorage.getItem(this.cloudMigrationKey()) === '1';
            if (this.findCloudReceiveConflict(snapshot,
              established && !this.cloudReceiveReview && !this.cloudPendingWrite)) {
              this.setCloudReceiveReview(snapshot);
              this.showToast('兩邊資料都已保留，請到資料安全查看雲端明細', 'info');
              return false;
            }
            const pendingAtComparison = localStorage.getItem('momo_cloud_pending_write');
            if (!established && this.hasMeaningfulLocalData()) await this.createPreCloudBackup();
            if (localStorage.getItem('momo_cloud_pending_write') !== pendingAtComparison) {
              this.setCloudReceiveReview(snapshot);
              return false;
            }
            const establishAt = new Date().toISOString();
            if (!await this.receiveCloudSnapshot(snapshot, { owner, establishAt })) return false;
            this.startCloudVersionPolling();
            this.cloudReady = true;
            this.cloudMigrationNeeded = false;
            this.cloudReceiveReview = null;
            this.cloudStatus = 'synced';
            this.cloudLastSync = establishAt;
            this.cloudMessage = `雲端資料已重新載入 · ${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`;
            this.saveCloudResumeCheckpoint(owner);
            this.runIntegrityCheck(false);
            this.runStartupCloudBackup();
            this.showToast('已重新載入 Supabase 資料');
            return true;
          } catch (error) {
            this.cloudStatus = this.cloudRestorePending ? 'restore_pending' : 'error';
            this.cloudMessage = this.cloudRestorePending
              ? '雲端載入失敗，本機還原版本仍受保護且未被覆蓋'
              : '雲端重新載入失敗，本機資料未變更';
            this.recordCloudSyncFailure('重新載入雲端資料', error, { restorePending: Boolean(this.cloudRestorePending) });
            this.showToast(`雲端載入失敗：${error.message}`, 'error', 7000);
            return false;
          }
        },
        cloudDetachedPrepaidIds(rows, orderIds) {
          return MomoCore.findDetachedPrepaidHistory(rows.map(row => ({
            id: row.id, customerId: row.customer_id, sourceOrderId: row.source_order_id,
            date: row.effective_date, kind: row.kind, bucket: row.bucket, signedAmount: row.signed_amount,
            systemManaged: row.system_managed, reversalOfEntryId: row.reversal_of_entry_id, transferGroupId: row.transfer_group_id
          })), orderIds);
        },
        cloudDeviceReplaceCounts(snapshot, owner) {
          const names = ['customers', 'orders', 'prepaid_ledger', 'expenses', 'inventory', 'crm_profiles', 'closeouts', 'service_configs'];
          if (!names.every(table => Array.isArray(snapshot?.[table])
            && snapshot[table].every(row => row?.owner_id === owner))) {
            throw new Error('雲端回傳資料不完整或帳號不符，未覆蓋本機');
          }
          const counts = { customers: snapshot.customers.length, orders: snapshot.orders.length,
            prepaidLedger: snapshot.prepaid_ledger.length, expenses: snapshot.expenses.length, inventory: snapshot.inventory.length };
          if (!this.businessRestoreTotal(counts)) throw new Error('雲端目前沒有帳目，不能用空白資料覆蓋本機');
          const ids = new Set(snapshot.customers.map(row => row.id));
          const orderIds = new Set(snapshot.orders.map(row => row.id));
          const detached = this.cloudDetachedPrepaidIds(snapshot.prepaid_ledger, orderIds);
          if (snapshot.orders.some(row => row.customer_id && !ids.has(row.customer_id)))
            throw new Error('部分雲端業績找不到對應顧客，未覆蓋本機');
          if (snapshot.prepaid_ledger.some(row => !ids.has(row.customer_id)))
            throw new Error('部分雲端儲值分錄找不到對應顧客，未覆蓋本機');
          if (snapshot.prepaid_ledger.some(row => row.source_order_id && !orderIds.has(row.source_order_id) && !detached.has(row.id)))
            throw new Error('部分儲值分錄缺少原訂單，且無法用完整歷史分錄核對，未覆蓋本機');
          counts.detachedPrepaidHistory = detached.size;
          return counts;
        },
        async requestCloudDeviceReplace() {
          if (this.deviceRecoveryBusy) return;
          const owner = this.authUser?.id;
          this.deviceRecoveryError = '';
          if (!owner || !this.authSession?.access_token || this.storageRecoveryBlocked
              || this.cloudSyncInFlight || this.cloudStatus === 'loading' || this.syncing || this.rowDeletionSyncing) {
            this.deviceRecoveryError = this.storageRecoveryBlocked ? '本機有尚未完成的回復。請關掉再重開，不要清除瀏覽器資料。' :
              !owner || !this.authSession?.access_token ? '讀取雲端：請先登入雲端。' : '目前正在同步，請完成後再試。';
            this.showToast(this.deviceRecoveryError, 'info');
            return;
          }
          const previousStatus = this.cloudStatus;
          this.cloudStatus = 'loading';
          try {
            const snapshot = await this.fetchCloudSnapshot();
            if (this.authUser?.id !== owner) return;
            const counts = this.cloudDeviceReplaceCounts(snapshot, owner);
            const cloud = this.restoreCountSummary(counts);
            const historicalNote = counts.detachedPrepaidHistory
              ? `\n\n有 ${counts.detachedPrepaidHistory} 筆歷史儲值分錄的原訂單已不在雲端；分錄、金額和原訂單編號會照原樣保留。` : '';
            const local = this.restoreCountSummary(this.backupComparableCounts());
            const customers=new Map(snapshot.customers.map(c=>[c.id,c]));
            const moneyRows=this.restoreMoneyRows({
              momo_orders:snapshot.orders.map(row=>this.cloudOrderLocalRow(row,customers.get(row.customer_id))),
              momo_expenses:snapshot.expenses.map(this.cloudExpenseLocalRow),
              momo_prepaidLedger:snapshot.prepaid_ledger.map(this.cloudPrepaidLocalRow)
            });
            this.showConfirm(
              `這台裝置：${local}\n雲端版本：${cloud}${historicalNote}\n\n確認後會先保存並驗證這台裝置的保護副本，再改用雲端帳目。未上傳的本機修改只留在副本，不會送到雲端。電腦和雲端原有資料都不會被覆蓋。`,
              () => this.replaceThisDeviceFromCloud(snapshot, owner),
              { moneyRows, title: '使用雲端覆蓋這台裝置', subtitle: '只取代這台裝置的本機帳目', tone: 'danger', confirmLabel: '備份後覆蓋這台' }
            );
          } catch (error) {
            this.deviceRecoveryError = `讀取雲端：${error.message || '無法取得完整資料，未覆蓋本機'}`;
            this.showToast(this.deviceRecoveryError, 'error', 8000);
          } finally {
            if (this.authUser?.id === owner) this.cloudStatus = previousStatus;
          }
        },
        async replaceThisDeviceFromCloud(snapshot, owner) {
          const check = () => {
            if (this.authUser?.id !== owner || !this.authSession?.access_token || this.cloudSyncInFlight || this.syncing || this.cloudStatus === 'loading') {
              throw new Error('登入或同步狀態已改變，請重新預覽');
            }
          };
          await this.withDeviceRecovery('pre_cloud_replace', () => {
            check();
            this.cloudDeviceReplaceCounts(snapshot, owner);
          }, archive => {
            check();
            const syncedAt = new Date().toISOString();
            this.applyCloudSnapshot(snapshot, {
              force: true,
              commit: entries => this.commitDeviceReplacement([...entries,
                ['momo_cloud_pending_write', null], ['momo_cloud_restore_pending', null],
                [this.cloudMigrationKey(), '1'], ['momo_cloud_last_sync', syncedAt]
              ], archive)
            });
            this.clearQueuedCloudSync();
            this.cloudPendingWrite = null;
            this.cloudRestorePending = null;
            this.cloudReceiveReview = null;
            this.cloudConflict = null;
            this.cloudReady = true;
            this.cloudMigrationNeeded = false;
            this.cloudStatus = 'synced';
            this.cloudLastSync = syncedAt;
            this.cloudMessage = '這台裝置已改用雲端版本；舊資料可在安全頁下載';
          });
          this.startCloudVersionPolling();
          this.saveCloudResumeCheckpoint(owner);
          this.runDataSafetyCheck(false);
          this.showToast('已改用雲端版本，並保留這台裝置的舊資料', 'success', 6500);
        },

        // API Sync & Data washing
        startPeriodList(){
          if(innerWidth>=768||!['orders','expenses'].includes(this.activeTab))return;
          this.$nextTick(()=>window.scrollTo({top:0,behavior:'instant'}));
        },
        shiftMonth(direction) {
          this.startPeriodList();
          if(innerWidth<768){
            this.$nextTick(()=>{
              const offset=direction<0?'-14px 0':'14px 0';
              for(const selector of ['.mobile-month-label','.studio-totals','.revenue-spark','.report-operations-panel','.orders-mobile-list','.expense-mobile-list']){
                this.iosMotion(document.querySelector(selector),offset,'0 0',180);
              }
            });
          }
          this.ordersCustomerHistoryId = null;
          const step = direction < 0 ? -1 : 1;
          if (this.annualNavigation || this.selectedMonth === 'All') {
            this.selectedYear = String(Number(this.selectedYear) + step);
            return;
          }
          let year = Number(this.selectedYear);
          let month = Number(this.selectedMonth) + step;
          if (month < 1) {
            month = 12;
            year -= 1;
          } else if (month > 12) {
            month = 1;
            year += 1;
          }
          this.selectedYear = String(year);
          this.selectedMonth = String(month).padStart(2, '0');
          this.lastMonthlySelection = this.selectedMonth;
        },
        toggleAnnualView() {
          if(this.annualNavigation) return this.setReportViewMode('monthly');
          if(this.activeTab==='report' && this.reportViewMode==='monthly') return this.setReportViewMode('annual');
          this.ordersCustomerHistoryId = null;
          if (this.selectedMonth === 'All') {
            this.selectedMonth = this.lastMonthlySelection || new Date().toLocaleDateString('sv-SE').slice(5, 7);
          } else {
            this.lastMonthlySelection = this.selectedMonth;
            this.selectedMonth = 'All';
          }
        },
        async fetchCalendarSyncResponse(baseUrl, queryString, payload, timeoutMs = 45000) {
          const expiring = this.authSession?.refresh_token && Number(this.authSession.expires_at) <= Date.now() / 1000 + 60;
          if (expiring) await this.refreshSupabaseSession();
          const send = () => this.fetchWithTimeout(`${baseUrl}/api/sync${queryString}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...this.authHeaders() },
            body: JSON.stringify(payload)
          }, timeoutMs);
          const response = await send();
          if (response.status === 401 && !expiring && await this.refreshSupabaseSession()) return await send();
          return response;
        },
        calendarResultMessage(saved) {
          const report = this.syncReport;
          const [year,month] = report.period.split('-');
          // Count a booking once even if it has multiple issues. Backups and
          // duplicate notices already handled by Order ID are not action items.
          const pending = new Set();
          let grouped = 0;
          for (const issue of this.syncIssueItems) {
            if (issue.source === 'backup' || (issue.severity !== 'error' && ['duplicate_order_id','duplicate_event'].includes(issue.type))) continue;
            if (issue.count) grouped += Number(issue.count) || 0;
            else pending.add(issue.orderId || issue.sourceEventId || issue.id);
          }
          const status = report.cloudAppendUnavailable ? '已讀取，裝置尚未核對，未寫入'
            : saved ? (this.manualCloudMode && this.manualChangesPending ? '已存本機，待上傳' : '已存本機')
            : report.cloudConfirmed ? `雲端已新增 ${report.cloudConfirmed} 筆` : '已讀取，本機未變動';
          const counts = [`新增 ${report.merged || 0} 筆`, `更新 ${report.updated || 0} 筆`];
          if(report.merged && Number.isFinite(report.addedAmount)) counts.splice(1,0,'新增合計 NT$ '+this.formatNumber(report.addedAmount));
          if (report.cancelled) counts.push(`取消 ${report.cancelled} 筆`);
          if (report.cloudDeferred) counts.push(`暫緩 ${report.cloudDeferred} 筆`);
          if (report.localDeferred) counts.push(`未存本機 ${report.localDeferred} 筆`);
          counts.push(`待確認 ${pending.size + grouped} 筆`);
          return `${year} 年 ${Number(month)} 月行事曆${status}\n${counts.join(' · ')}`;
        },
        pickCalendarMonth(month) {
          const period = this.calendarPickerYear + '-' + month;
          this.$refs.calendarPicker.close();
          return this.syncFromApi({period});
        },
        syncFromApi(options = {}) {
          const syncOptions = { ...this.normalizeCalendarSyncOptions(options) };
          if (this.deviceRecoveryBusy || this.manualUpload) return Promise.resolve(false);
          if (this.cloudRestorePending) {
            if (!syncOptions.silent) this.showToast('本機還原受保護，請先決定是否改用雲端版本', 'info');
            return Promise.resolve(false);
          }
          if (this.storageRecoveryBlocked) {
            if (!syncOptions.silent) this.showToast('資料回復尚未完成，行事曆同步已暫停', 'error', 8000);
            return Promise.resolve(false);
          }
          if (this._calendarSyncPromise) {
            if (!syncOptions.silent && !syncOptions.automatic) {
              const now = Date.now();
              if (!this._calendarSyncJoinNotifiedAt || now - this._calendarSyncJoinNotifiedAt > 2500) {
                this._calendarSyncJoinNotifiedAt = now;
                this.showToast('行事曆已在同步中，會沿用同一次連線', 'info', 3500);
              }
            }
            return this._calendarSyncPromise;
          }
          if (!syncOptions.period && (this.annualNavigation || this.selectedMonth === 'All')) {
            if (!syncOptions.silent) {
              this.calendarPickerYear = this.selectedYear;
              this.$nextTick(() => this.$refs.calendarPicker?.showModal());
            }
            return Promise.resolve(false);
          }
          // Keep the same month through network waits, retries and completion
          // even when the user navigates elsewhere while the request is open.
          syncOptions.period ||= `${this.selectedYear}-${this.selectedMonth}`;
          const trackedPromise = this._syncFromApiOnce(syncOptions).catch(error =>
            this.handleCalendarSyncFailure(error, syncOptions)
          ).finally(() => {
            if (this._calendarSyncPromise === trackedPromise) {
              this._calendarSyncPromise = null;
              this.syncing = false;
            }
          });
          this._calendarSyncPromise = trackedPromise;
          return trackedPromise;
        },
        async _syncFromApiOnce(syncOptions = {}) {
          const silent = Boolean(syncOptions.silent);
          if (this.storageRecoveryBlocked) return false;
          if (this.authConfig.required && !this.authSession?.access_token) {
            this.authError = '請先登入後再同步行事曆';
            if (!silent) this.showAuthSheet = true;
            const error = new Error('尚未登入');
            this.setCalendarSyncError(error, 401, '', { silent, period:syncOptions.period });
            this.markCalendarSyncFailure(error, syncOptions);
            return false;
          }
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(syncOptions.period)) {
            if (!silent) this.showToast('請先選擇有效的行事曆月份', 'error', 5000);
            return false;
          }

          this.syncing = true;
          this.cancelCalendarSyncRetry();
          this.calendarSyncFallbackActive = false;
          this.markCalendarSyncAttempt(syncOptions);
          if (silent) {
            this.calendarAutoSyncStatus = 'syncing';
            this.calendarAutoSyncMessage = '背景同步行事曆…';
          } else {
            this.calendarAutoSyncStatus = 'syncing';
            this.calendarAutoSyncMessage = '同步中…';
          }

          const [year, month] = syncOptions.period.split('-');
          const queryString = `?year=${year}&month=${Number(month)}`;

          let response;
          const productionApi = 'https://mo2-z7d1.onrender.com';
          const primaryApi = this.apiBaseUrl || (window.location.origin === productionApi ? window.location.origin : productionApi);
          const syncPayload = this.buildCalendarSyncPricingPayload();
          const slowResponseTimer = setTimeout(() => this.activateCalendarSyncFallback(syncOptions), 10000);
          try {
            // 正式站直接使用同網域 API；本機開發時沿用偵測到的本機 API。
            response = await this.fetchCalendarSyncResponse(
              primaryApi,
              queryString,
              syncPayload,
              primaryApi.includes('127.0.0.1') ? 1500 : 45000
            );
            console.log(`成功連線至 ${primaryApi} 同步！`);
          } catch (e) {
            if (primaryApi === productionApi) {
              console.error('API Sync Error:', e);
              clearTimeout(slowResponseTimer);
              this.syncing = false;
              return this.handleCalendarSyncFailure(e, syncOptions);
            }
            console.log('本機後端未啟動或連線超時，切換為 Render 雲端後端...');
            try {
              response = await this.fetchCalendarSyncResponse(productionApi, queryString, syncPayload, 45000);
            } catch (err) {
              console.error('API Sync Error:', err);
              clearTimeout(slowResponseTimer);
              this.syncing = false;
              return this.handleCalendarSyncFailure(err, syncOptions);
            }
          }

          try {
            if (!response.ok) {
              const detail = await response.text().catch(() => '');
              const error = new Error(`HTTP ${response.status}`);
              error.httpStatus = response.status;
              error.detail = detail;
              throw error;
            }

            const resData = await response.json();
            const orders = resData.orders || (resData.data && resData.data.orders);
            if (resData && Array.isArray(orders)) {
              const cancelledEventIds = resData.cancelledEventIds || (resData.data && resData.data.cancelledEventIds) || [];
              const backendIssues = resData.issues || (resData.data && resData.data.issues) || [];
              const rawQuarantine = resData.quarantinedEvents || resData.data?.quarantinedEvents || [];
              const quarantinedEvents = rawQuarantine.filter(event => event.type !== 'missing_description');
              const missingDescriptionEvents = resData.missingDescriptionEvents || resData.data?.missingDescriptionEvents
                || rawQuarantine.filter(event => event.type === 'missing_description');
              const acceptedOrderIds = new Set((Array.isArray(orders) ? orders : [])
                .map(order => String(order?.orderId || order?.order_id || '').trim().toLocaleLowerCase('zh-TW'))
                .filter(Boolean));
              const quarantinedEventIds = (Array.isArray(quarantinedEvents) ? quarantinedEvents : [])
                .map(event => String(event?.sourceEventId || '').trim())
                .filter(Boolean);
              const quarantinedOrderIds = (Array.isArray(quarantinedEvents) ? quarantinedEvents : [])
                .map(event => String(event?.orderId || '').trim().toLocaleLowerCase('zh-TW'))
                .filter(orderId => orderId && !acceptedOrderIds.has(orderId));
               clearTimeout(slowResponseTimer);
               this.persistCalendarAutoSyncState({ lastReadAt: new Date().toISOString() });
               this.calendarAutoSyncMessage = '正在保存到這台裝置…';
               const calendarOptions = {
                silent,
                preserveExistingCalendarOrders: (resData.preserveExistingCalendarOrders ?? resData.data?.preserveExistingCalendarOrders) === true,
                missingDescriptionEvents,
                quarantinedEventIds,
                quarantinedOrderIds
              };
              const appendOnly = Boolean(this.cloudReceiveReview || this.cloudConflict || (this.manualCloudMode && this.cloudPendingWrite));
              const report = appendOnly
                ? await this.appendCalendarWhileReviewing(orders, cancelledEventIds, { ...calendarOptions, stageOnly: this.manualCloudMode })
                : await this.commitCalendarSyncToDevice(orders, cancelledEventIds, calendarOptions);
              const normalizedBackendIssues = (Array.isArray(backendIssues) ? backendIssues : []).filter(issue => issue.type !== 'missing_description').map((issue, index) => ({
                ...issue,
                id: issue.id || `${new Date().toISOString()}-backend-${index + 1}`,
                type: issue.type || issue.code || 'calendar_quarantine',
                severity: issue.severity || 'error',
                message: issue.message || '行事曆事件未通過入帳規則，已隔離。',
                source: 'backend'
              }));
              report.issues = [...normalizedBackendIssues, ...(report.issues || [])];
              report.quarantined = Array.isArray(quarantinedEvents) ? quarantinedEvents.length : 0;
              report.skipped += report.quarantined;
              report.warnings += normalizedBackendIssues.filter(issue => issue.severity === 'warning').length;
              this.lastSyncTime = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
               try { localStorage.setItem('momo_last_sync_time', this.lastSyncTime); } catch (_) {}
              this.syncReport = this.compactCalendarSyncReport({
                ...report,
                deviceSaved: appendOnly ? report.localAppended > 0 : !!report.saved,
                diagnostics: resData.diagnostics || (resData.data && resData.data.diagnostics) || {},
                syncedAt: new Date().toISOString(),
                period: syncOptions.period
              });
              this.queueLocalDiagnosticRecord('calendar', this.syncReport);
              this.clearCalendarSyncError();
              this.markCalendarSyncSuccess({ ...syncOptions, cloudAppendOnly: appendOnly,
                saved: appendOnly ? report.localAppended > 0 : report.saved });
              this.runIntegrityCheck(false);
              return true;
            } else {
              throw new Error('伺服器回傳之資料格式有誤');
            }
          } catch (e) {
            console.error('API Sync Error:', e);
            let detail = e.detail || '';
            try {
              const parsed = detail ? JSON.parse(detail) : null;
              detail = parsed?.detail || detail;
            } catch (_) {}
            return this.handleCalendarSyncFailure(e, syncOptions, e.httpStatus || 0, detail);
          } finally {
            clearTimeout(slowResponseTimer);
            this.syncing = false;
          }
        },

        canAppendCalendarWhileReviewing(owner) {
          return Boolean(owner && this.authUser?.id === owner && this.authSession?.access_token && this.online &&
            localStorage.getItem(this.cloudMigrationKey()) === '1' && !this.storageRecoveryBlocked && !this.cloudRestorePending &&
            !this.deviceRecoveryBusy && !this.cloudApplying && !this.cloudSyncInFlight && !this.formActionBusy?.order &&
            !localStorage.getItem('momo_restore_in_progress') && !localStorage.getItem('momo_cloud_restore_pending'));
        },
        calendarAppendKeys(row) {
          const event = String(row?.source_event_id || row?.sourceEventId || row?.eventId || '').trim();
          const order = String(row?.external_order_id || row?.orderId || row?.order_id || '').trim().toLowerCase();
          return [event && `event:${event}`, order && `order:${order}`].filter(Boolean);
        },
        calendarAppendDetailsMatch(a, b) {
          return (a.date || a.order_date) === (b.date || b.order_date) &&
            this.normalizeSyncServiceKey(a.serviceName || a.service_name || a.service) === this.normalizeSyncServiceKey(b.serviceName || b.service_name || b.service) &&
            Number(a.amount) === Number(b.amount) && (a.paymentMethod || a.payment_method) === (b.paymentMethod || b.payment_method);
        },
        calendarSourceDifference(saved, incoming) {
          if (saved.deletedAt || (saved.syncStatus || saved.sync_status) === 'cancelled') return null;
          const name = saved.customerName || saved.customer_name_snapshot;
          const payment = incoming.paymentMethod;
          const sameCustomer = (!name || MomoCore.customerTitleKey(name) === MomoCore.customerTitleKey(incoming.customerName || incoming.name)) &&
            (!incoming.customerId || incoming.customerId === (saved.customerId || saved.customer_id));
          if (this.calendarAppendDetailsMatch(saved, incoming) && sameCustomer &&
              (payment !== '現金＋儲值扣款' || Number(saved.cashAmount ?? saved.cash_amount) === Number(incoming.cashAmount)) &&
              (payment !== '儲值進帳' || (saved.topupChannel || saved.topup_channel) === incoming.topupChannel)) return null;
          const orderId = incoming.orderId || incoming.order_id;
          const amount = Number(saved.amount) !== Number(incoming.amount) ? `（原帳 NT$ ${saved.amount}，新行事曆 NT$ ${incoming.amount}）` : '';
          return { type: 'calendar_source_difference', severity: 'warning', id: `calendar-source-${orderId}`,
            date: saved.date || saved.order_date, orderId, sourceEventId: incoming.sourceEventId,
            message: `預約 ${orderId} 的內容不同${amount}，已保留原帳。` };
        },
        async appendCalendarWhileReviewing(rawOrders, cancelledIds, options = {}) {
          const owner = this.authUser?.id;
          const allowed = () => this.canAppendCalendarWhileReviewing(owner);
          const report = { received: rawOrders.length, cloudAppendOnly: true, cloudConfirmed: 0, cloudDeferred: 0, localDeferred: 0,
            localAppended: 0, merged: 0, updated: 0, cancelled: 0, unchanged: 0, skipped: 0, warnings: 0, issues: [], unmatchedServices: [] };
          const defer = () => { report.cloudDeferred++; report.skipped++; };
          if (!allowed()) {
            report.cloudAppendUnavailable = true;
            report.cloudDeferred = report.skipped = rawOrders.length;
            return report; // Reading Calendar does not authorize new writes on an unverified device.
          }
          const [orders, customers, closeouts] = await Promise.all([
            this.fetchCloudRows('orders'), this.fetchCloudRows('customers'), this.fetchCloudRows('closeouts', 'select=closeout_date')
          ]);
          if (!allowed()) throw new Error('登入或資料保護狀態已變更，沒有開始寫入行事曆帳目。');
          const locks = new Set(closeouts.map(row => row.closeout_date));
          const locked = date => locks.has(date) || this.isDateLocked(date);
          const index = rows => {
            const indexed = new Map();
            for (const row of rows) for (const key of this.calendarAppendKeys(row)) {
              if (!indexed.has(key)) indexed.set(key, []);
              indexed.get(key).push(row);
            }
            return indexed;
          };
          const local = this.orders;
          const savedLocal = localStorage.getItem('momo_orders');
          const localIndex = index(local);
          const remoteIndex = index(orders);
          const storedPending = safeParse(localStorage.getItem('momo_cloud_pending_write'), null);
          const validOldPending = storedPending?.ownerId === owner && storedPending.reason === 'calendar_sync' &&
            Date.parse(storedPending.at) >= Date.parse(this.cloudLastSync);
          const missingIds = new Set((options.missingDescriptionEvents || []).map(row => row.sourceEventId));
          const noWriteKeys = new Set([
            ...[...cancelledIds, ...(options.quarantinedEventIds || []), ...missingIds].map(id => `event:${id}`),
            ...(options.quarantinedOrderIds || []).map(id => `order:${id}`)
          ]);
          for (const key of noWriteKeys) {
            if (options.preserveExistingCalendarOrders && key.startsWith('order:')) continue;
            const active = [...(remoteIndex.get(key) || []), ...(localIndex.get(key) || [])]
              .find(row => row.source === 'google_calendar' && (row.sync_status || row.syncStatus) !== 'cancelled');
            if (!active) continue;
            if (key.startsWith('event:') && missingIds.has(key.slice(6))) {
              report.warnings++;
              report.issues.push({ id: `calendar-description-${key}`, sourceEventId: key.slice(6),
                type: 'booked_description_cleared', severity: 'warning',
                message: '這筆已入帳的預約現在沒有描述，原帳保留。請確認行事曆是否誤刪了描述。' });
            } else defer();
          }
          const oldByDate = new Map();
          // Older Calendar rows without source IDs cannot safely be counted again.
          for (const row of [...orders, ...local]) {
            if (!String(row.id).startsWith('sync_') || row.source_event_id || row.sourceEventId) continue;
            const date = row.date || row.order_date;
            if (!oldByDate.has(date)) oldByDate.set(date, []);
            oldByDate.get(date).push(row);
          }
          const plannedKeys = new Set();
          const alreadyInCloud = [];
          const candidates = rawOrders.filter(row => {
            const keys = this.calendarAppendKeys(row);
            const date = row.date;
            if (keys.length !== 2 || keys.some(key => noWriteKeys.has(key))) { defer(); return false; }
            const remote = [...new Set(keys.flatMap(key => remoteIndex.get(key) || []))];
            const previous = [...new Set(keys.flatMap(key => localIndex.get(key) || []))];
            // A different calendar may carry the same booking under a new event ID.
            // Neither stage a copy nor import the cloud row over pending local edits.
            if (options.preserveExistingCalendarOrders) {
              const saved = [...previous, ...remote].find(order => !this.calendarAppendKeys(order).includes(keys[0]));
              if (saved) {
                const issue = this.calendarSourceDifference(saved, row);
                if (issue) { report.issues.push(issue); report.warnings++; }
                report.unchanged++;
                return false;
              }
            }
            if (remote.length) {
              const found = remote[0];
              if (remote.length === 1 && found.source === 'google_calendar' && found.sync_status === 'active' &&
                MomoCore.isDirectPayment(found.payment_method) && keys.every(key => this.calendarAppendKeys(found).includes(key)) &&
                this.calendarAppendDetailsMatch(found, row)) {
                report.unchanged++;
                if (!previous.length && !locked(date)) alreadyInCloud.push(found);
              } else defer();
              return false;
            }
            if (!MomoCore.isDirectPayment(row.paymentMethod) || locked(date) || keys.some(key => plannedKeys.has(key)) ||
              (oldByDate.get(date) || []).some(old => this.calendarAppendDetailsMatch(old, row))) { defer(); return false; }
            if (previous.length) {
              const found = previous[0];
              // Resume only recognizable unsent Calendar rows. A known cloud row that
              // disappeared, a manual cancellation, or a locally edited row is not a new booking.
              if (previous.length !== 1 || !validOldPending || found.id !== `gcal_${keys[0].slice(6)}` || found.version != null ||
                found.deletedAt || found.syncStatus !== 'active' || found.source !== 'google_calendar' ||
                Date.parse(found.lastSyncedAt) < Date.parse(this.cloudLastSync) || !Number.isFinite(Date.parse(found.lastSyncedAt)) ||
                !keys.every(key => this.calendarAppendKeys(found).includes(key)) || !this.calendarAppendDetailsMatch(found, row) ||
                MomoCore.customerTitleKey(found.customerName) !== MomoCore.customerTitleKey(row.customerName || row.name)) { defer(); return false; }
            }
            keys.forEach(key => plannedKeys.add(key));
            return true;
          });
          const original = { orders: this.orders, customers: this.customers };
          let payloads = [];
          if (candidates.length) {
            try {
              // Reuse the existing parser/validation but don't mutate existing orders,
              // allocate customer accounts, or reconcile prepaid balances in this path.
              this.orders = [];
              this.customers = customers.filter(row => !row.archived_at && !row.merged_into_customer_id)
                .map(row => ({ id: row.id, name: row.name, gender: row.gender }));
              const planned = this.washAndMergeOrders(candidates, [], { silent: true, noNewCalendarCustomers: true });
              payloads = this.buildCloudPayloads().orders;
              report.skipped += planned.skipped;
              report.warnings += planned.warnings;
              report.issues.push(...planned.issues);
              report.unmatchedServices = planned.unmatchedServices;
            } finally {
              Object.assign(this, original);
            }
          }
          const receipts = [...alreadyInCloud];
          if (options.stageOnly) {
            if (!allowed() || this.orders !== local || localStorage.getItem('momo_orders') !== savedLocal) return report;
            const additions = payloads.filter(row=>!this.calendarAppendKeys(row).some(key=>localIndex.has(key))).map(row=>{
              const customer = this.rawCustomerMap[row.customer_id];
              const name = customer?.name || customers.find(item=>item.id===row.customer_id)?.name || row.customer_name_snapshot;
              const model = this.cloudOrderLocalRow({ ...row, customer_id:customer?.id || null, customer_name_snapshot:name }, customer);
              delete model.version;
              return { ...model, manualCalendarOwner: owner };
            });
            if (additions.length) {
              const marker = { at:new Date().toISOString(), ownerId:owner, reason: storedPending?.ownerId === owner ? storedPending.reason : 'calendar_sync' };
              const next = [...this.orders,...additions];
              const archive = await this.prepareCalendarWriteJournal();
              try {
                if (!allowed() || archive.owner !== owner || this.orders !== local || localStorage.getItem('momo_orders') !== savedLocal)
                  throw new Error('資料剛有變動，這次未寫入。');
                this.commitDeviceReplacement([['momo_orders',JSON.stringify(next)], ['momo_cloud_pending_write',JSON.stringify(marker)]], archive);
              } finally { this.releaseTemporaryWriteJournal(archive.id); }
              this.orders = next;
              this.cloudPendingWrite = marker;
              report.localAppended = report.merged = additions.length;
              report.addedAmount=additions.reduce((sum,row)=>sum+Number(row.amount),0);
            }
            return report;
          }
          const send = async batch => {
            if (!allowed() || localStorage.getItem('momo_orders') !== savedLocal) { batch.forEach(defer); return; }
            const live = index(this.orders);
            const eligible = batch.filter(row => {
              const time = this.calendarAppendKeys(row);
              // Don't initialize a row if the device changed it during the network read.
              if (locked(row.order_date) || time.some(key => (live.get(key) || []).some(saved =>
                !localIndex.get(key)?.includes(saved) || saved.deletedAt || saved.syncStatus === 'cancelled' ||
                !this.calendarAppendDetailsMatch(saved, row)))) { defer(); return false; }
              return true;
            });
            if (!eligible.length) return;
            try {
              const written = await this.cloudRequest('orders', { method: 'POST', query: 'on_conflict=id',
                prefer: 'resolution=ignore-duplicates,return=representation', body: eligible.map(row => ({ ...row, version: 1 })) });
              if (this.authUser?.id !== owner) return;
              const saved = new Map((Array.isArray(written) ? written : []).map(row => [row.id, row]));
              for (const row of eligible) {
                const receipt = saved.get(row.id);
                if (receipt?.owner_id !== owner || !this.comparableCloudRow('orders', row, receipt)) { defer(); continue; }
                receipts.push(receipt);
                report.cloudConfirmed++;
              }
            } catch (error) {
              // A concurrent import can win one of the Calendar uniqueness constraints,
              // or lock one date. Retry the other rows without changing the winner.
              if (!['23505', '23503', '55000'].includes(error.code)) throw error;
              if (eligible.length === 1) { defer(); return; }
              for (const row of eligible) await send([row]);
            }
          };
          for (let offset = 0; offset < payloads.length; offset += 20) {
            const batch = payloads.slice(offset, offset + 20);
            try { await send(batch); }
            catch (error) {
              if (!report.cloudConfirmed) throw error;
              payloads.slice(offset).forEach(defer);
              break;
            }
          }
          report.merged = report.cloudConfirmed;
          if (!receipts.length || this.authUser?.id !== owner) return report;
          if (this.cloudReceiveReview) {
            const previous = this.cloudReceiveReview;
            const cloudOrderRows = new Map(orders.map(row => [row.id, row]));
            receipts.forEach(row => cloudOrderRows.set(row.id, row));
            this.setCloudReceiveReview({ orders: [...cloudOrderRows.values()], customers, expenses: [] }, previous.pendingChecked
              ? { conflicts: [previous.pendingConflict], uploaded: previous.otherEditsPending } : null);
            this.cloudReceiveReview.expenses = previous.expenses;
          }
          // At most one atomic local key changes; old rows, pending marker, customers,
          // and the prepaid ledger all keep their original values.
          const currentIndex = index(this.orders);
          const additions = receipts.filter(row => !this.calendarAppendKeys(row).some(key => currentIndex.has(key)));
          if (!additions.length) return report;
          const locallySafe = additions.filter(row => !row.customer_id || this.rawCustomerMap[row.customer_id]);
          report.localDeferred = additions.length - locallySafe.length;
          if (!locallySafe.length) return report;
          if (!allowed() || this.orders !== local || localStorage.getItem('momo_orders') !== savedLocal) {
            report.localDeferred += locallySafe.length;
            return report;
          }
          const receivedRows = locallySafe.map(row => this.cloudOrderLocalRow(row, this.rawCustomerMap[row.customer_id]));
          const next = [...this.orders, ...receivedRows];
          try {
            localStorage.setItem('momo_orders', JSON.stringify(next));
            this.orders = next;
            report.localAppended = receivedRows.length;
          } catch (_) {
            report.localDeferred += locallySafe.length;
          }
          return report;
        },
        async commitCalendarSyncToDevice(rawOrders, cancelledEventIds, options) {
          let archive, original;
          let changed = false;
          let pending = null;
          let report;
          try {
            archive = await this.prepareCalendarWriteJournal();
            if ((this.authUser?.id || null) !== archive.owner || this.cloudReceiveReview || this.cloudRestorePending)
              throw new Error('裝置的帳號或雲端狀態剛有變動，這次未寫入，請重新同步。');
            // Stage only state Calendar is allowed to change. Keep the original
            // objects untouched so a failed write restores the exact in-memory books.
            original = { orders: this.orders, customers: this.customers, prepaidLedger: this.prepaidLedger };
            this.orders = this.orders.map(order => ({ ...order }));
            this.customers = this.customers.map(customer => ({ ...customer }));
            this.prepaidLedger = [...this.prepaidLedger];
            report = this.washAndMergeOrders(rawOrders, cancelledEventIds, {
              ...options, silent: true, manualCalendarOwner: this.manualCloudMode ? archive.owner : null,
              persist: changedOrderIds => {
                if (changedOrderIds?.size === 0) return;
                this.reconcilePrepaidLedger(null, changedOrderIds);
                const entries = [
                  ['momo_orders', JSON.stringify(this.orders)],
                  ['momo_customers', JSON.stringify(this.customers)],
                  ['momo_prepaidLedger', JSON.stringify(this.prepaidLedger)],
                  ['momo_data_schema_version', String(this.dataSchemaVersion)]
                ];
                const before = new Map(archive.previous);
                const updates = entries.filter(([key, value]) => before.get(key) !== value);
                if (!updates.length) {
                  if (archive.previous.some(([key, value]) => localStorage.getItem(key) !== value))
                    throw new Error('這台裝置的資料剛有更新，這次未寫入，請重新同步。');
                  return;
                }
                if (this.cloudLastSync && !this.cloudApplying) {
                  pending = { at: new Date().toISOString(), reason: 'calendar_sync', ownerId: archive.owner };
                  updates.push(['momo_cloud_pending_write', JSON.stringify(pending)]);
                }
                this.commitDeviceReplacement(updates, archive);
                changed = true;
              }
            });
          } catch (error) {
            if (original) Object.assign(this, original);
            const failure = new Error(error?.message || '本機未儲存。');
            failure.code = 'CALENDAR_LOCAL_STORAGE';
            throw failure;
          } finally {
            if (archive) this.releaseTemporaryWriteJournal(archive.id);
          }
          if (changed) {
            if (pending) this.cloudPendingWrite = pending;
            this.queueCloudSync(1200, { pendingStored: Boolean(pending) });
          } else if (original) Object.assign(this, original);
          return { ...report, saved: changed };
        },
        washAndMergeOrders(rawOrders, cancelledEventIds = [], options = {}) {
          if (this.storageRecoveryBlocked) {
            throw new Error('資料回復尚未完成，已阻止 Calendar 改寫本機資料');
          }
          let mergedCount = 0;
          let addedAmount = 0;
          let updatedCount = 0;
          let unchangedCount = 0;
          let cancelledCount = 0;
          let skippedCount = 0;
          let warningCount = 0;
          const issues = [];
          const unmatchedServices = new Map();
          let issueSeq = 0;
          const syncRunAt = new Date().toISOString();
          const addIssue = (type, severity, message, context = {}) => {
            const issue = {
              id: `${syncRunAt}-${++issueSeq}`,
              type,
              severity,
              message,
              at: syncRunAt,
              ...context
            };
            issues.push(issue);
            return issue;
          };
          const addUnmatchedService = (serviceName, context = {}) => {
            const name = String(serviceName || '').trim();
            const key = this.normalizeSyncServiceKey(name);
            if (!key) return;
            const row = unmatchedServices.get(key) || {
              key,
              serviceName: name,
              count: 0,
              latestDate: '',
              customers: [],
              unmatchedServices: [],
              example: null
            };
            row.count += 1;
            if (context.date && context.date > row.latestDate) row.latestDate = context.date;
            if (context.customerName && !row.customers.includes(context.customerName)) row.customers.push(context.customerName);
            (context.unmatchedServices || []).forEach(item => {
              if (item && !row.unmatchedServices.includes(item)) row.unmatchedServices.push(item);
            });
            if (!row.example) row.example = { ...context, serviceName: name };
            unmatchedServices.set(key, row);
          };
          const bySourceEventId = new Map(
            this.orders
              .filter(order => order.sourceEventId)
              .map(order => [String(order.sourceEventId), order])
          );
          const byExternalOrderId = new Map(
            this.orders
              .filter(order => order.orderId)
              .map(order => [String(order.orderId).trim().toLocaleLowerCase('zh-TW'), order])
          );
          const seenIncomingOrderIds = new Set();
          const preserveExisting = options.preserveExistingCalendarOrders === true;
          const changedOrderIds = preserveExisting ? new Set() : null;
          const retainedOrders = new Set();

          rawOrders.forEach(raw => {
            // Backend output is already accounting-normalized. Preserve legitimate
            // spaces in names instead of truncating `王 小美` to `王`.
            const rawName = String(raw.customerName || raw.name || '');
            const customerName = rawName.trim().replace(/\s+/g, ' ');

            if (this.isBlockedSlot(customerName)) {
              skippedCount++;
              return; // Skip sync for block slots
            }

            // Preserve service tokens; only normalize explicit plus separators and notes.
            const rawService = String(raw.serviceName || raw.service || '');
            let serviceName = rawService.replace(/Service:\s*/gi, '');
            // 移除 [大分類] 與 (圓括號備註)
            serviceName = serviceName.replace(/\[.*?\]/g, ' ');
            serviceName = serviceName.replace(/（.*?）/g, ' ');
            serviceName = serviceName.replace(/\(.*?\)/g, ' ');
            serviceName = serviceName
              .replace(/\s*[+＋]\s*/g, ' + ')
              .replace(/\s+/g, ' ')
              .trim();

            // 3. Gender determination: 只從姓名判斷，避免「男生短髮」污染女客性別
            const isMale = /[先生哥男\u{1F466}]/u.test(rawName);
            const gender = isMale ? '男' : '女';

            // 4. 付款方式必須由行事曆明確提供，不把缺漏誤判成現金。
            const paymentMethod = String(raw.paymentMethod || '').trim();
            const topupChannel = paymentMethod === '儲值進帳'
              ? (['現金', '轉帳'].includes(raw.topupChannel) ? raw.topupChannel : null)
              : null;

            // Extract amount & date
            const amount = Number(raw.amount) || 0;
            const cashAmount = Number(raw.cashAmount) || 0;
            const date = String(raw.date || '').trim();
            const sourceEventId = String(raw.sourceEventId || raw.eventId || '').trim();
            const orderId = String(raw.orderId || raw.order_id || '').trim() || null;
            const normalizedOrderId = orderId ? orderId.toLocaleLowerCase('zh-TW') : '';
            const calendarCustomerId = String(raw.customerId || raw.customer_id || '').trim();
            const actualDurationMinutes = this.normalizeMinutes(raw.actualDurationMinutes);
            const calendarDurationMinutes = this.normalizeMinutes(raw.calendarDurationMinutes);
            const calendarStart = raw.calendarStart || raw.calendar_start_at || null;
            const calendarEnd = raw.calendarEnd || raw.calendar_end_at || null;
            const pricingSource = raw.pricingSource || raw.pricing_source || null;
            const rawUnmatchedServices = raw.pricingUnmatchedServices || raw.pricing_unmatched_services || [];
            const pricingUnmatchedServices = Array.isArray(rawUnmatchedServices)
              ? rawUnmatchedServices.map(item => String(item || '').trim()).filter(Boolean)
              : [];
            const serviceConfigUpdatedAt = raw.serviceConfigUpdatedAt || raw.service_config_updated_at || null;

            const validPaymentMethods = ['現金', '轉帳', '儲值扣款', '現金＋儲值扣款', '儲值進帳'];
            const today = new Date().toLocaleDateString('sv-SE');
            const calendarEndMs = calendarEnd ? Date.parse(calendarEnd) : NaN;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !customerName.trim() || !serviceName.trim()) {
              skippedCount++;
              addIssue('invalid_required_fields', 'error', '行事曆資料缺少日期、顧客或服務名稱，已隔離且未入帳。', {
                date,
                customerName,
                serviceName,
                sourceEventId,
                rawService
              });
              return;
            }
            if (!sourceEventId || !orderId) {
              skippedCount++;
              addIssue(!orderId ? 'missing_order_id' : 'missing_event_id', 'error', !orderId
                ? '行事曆事件缺少 Order ID，已隔離且未入帳。'
                : '行事曆事件缺少 Event ID，已隔離且未入帳。', {
                date,
                customerName,
                serviceName,
                sourceEventId,
                orderId,
                amount
              });
              return;
            }
            if (date > today || (Number.isFinite(calendarEndMs) && calendarEndMs > Date.now())) {
              skippedCount++;
              addIssue('future_or_incomplete_event', 'error', '尚未完成的未來預約不會提前列入營收。', {
                date,
                customerName,
                serviceName,
                sourceEventId,
                orderId
              });
              return;
            }
            if (amount <= 0) {
              skippedCount++;
              addIssue('invalid_amount', 'error', `服務「${serviceName}」缺少有效正金額，已隔離且未入帳。`, {
                date,
                customerName,
                serviceName,
                sourceEventId,
                orderId,
                amount,
                pricingSource,
                unmatchedServices: pricingUnmatchedServices
              });
              return;
            }
            if (!validPaymentMethods.includes(paymentMethod)) {
              skippedCount++;
              addIssue('invalid_payment', 'error', `付款方式「${paymentMethod || '未填'}」無效，已隔離且未入帳。`, {
                date,
                customerName,
                serviceName,
                sourceEventId,
                orderId,
                amount,
                paymentMethod
              });
              return;
            }
            if (paymentMethod === '儲值進帳' && !topupChannel) {
              skippedCount++;
              addIssue('missing_topup_channel', 'error', '儲值進帳必須明確標示現金或轉帳收款，該事件未入帳。', {
                date,
                customerName,
                serviceName,
                sourceEventId,
                orderId,
                amount
              });
              return;
            }
            if (paymentMethod === '現金＋儲值扣款' && (cashAmount <= 0 || cashAmount >= amount)) {
              skippedCount++;
              addIssue('invalid_mixed_payment', 'error', '混合付款的現金金額需大於 0 且小於消費總額，該事件未入帳。', {
                date,
                customerName,
                serviceName,
                sourceEventId,
                orderId,
                amount,
                cashAmount,
                paymentMethod
              });
              return;
            }
            if (seenIncomingOrderIds.has(normalizedOrderId)) {
              skippedCount++;
              warningCount++;
              addIssue('duplicate_order_id', 'warning', `Order ID「${orderId}」重複，後續事件已去重且未重複入帳。`, {
                date,
                customerName,
                serviceName,
                sourceEventId,
                orderId,
                amount
              });
              return;
            }
            // 先辨識既有來源，再判斷鎖帳。完全相同的舊事件應計為 unchanged，
            // 只有鎖帳日的新事件才需要逐筆警告。
            const byOrder = byExternalOrderId.get(normalizedOrderId);
            const byEvent = bySourceEventId.get(sourceEventId);
            if (byEvent && ((byOrder && byOrder !== byEvent) ||
                (byEvent.orderId && byEvent.orderId !== byEvent.id && String(byEvent.orderId).trim().toLowerCase() !== normalizedOrderId))) {
              skippedCount++;
              addIssue('calendar_identity_conflict', 'error', '預約編號與既有事件對不上，未改寫原單。', {date, orderId, sourceEventId});
              return;
            }
            let existing = byOrder || byEvent || null;
            if (!existing && sourceEventId) {
              const legacyCandidates = this.orders.filter(order =>
                !order.sourceEventId
                && (!order.orderId || order.orderId === order.id)
                && String(order.id || '').startsWith('sync_')
                && order.date === date
                && order.customerName === customerName
                && (Number(order.amount) === amount || (order.source === 'google_calendar' && Number(order.amount) > 0))
                && order.serviceName === serviceName
              );
              if (legacyCandidates.length === 1) existing = legacyCandidates[0];
            }
            const differentEvent = preserveExisting && existing && existing.sourceEventId !== sourceEventId;
            if (differentEvent || (existing?.deletedAt && existing.syncStatus === 'cancelled')) {
              // Order ID identifies the booking; only its original event may revise the ledger.
              seenIncomingOrderIds.add(normalizedOrderId);
              if (preserveExisting) retainedOrders.add(existing);
              if (differentEvent) {
                const issue = this.calendarSourceDifference(existing, { ...raw, customerName, serviceName, orderId, sourceEventId });
                if (issue) { issues.push(issue); warningCount++; }
              }
              unchangedCount++;
              return;
            }
            if (this.isDateLocked(date) && !existing) {
              skippedCount++;
              warningCount++;
              addIssue('date_locked', 'warning', `${date} 已打烊鎖帳，同步資料已跳過。`, {
                date,
                customerName,
                serviceName,
                sourceEventId,
                amount
              });
              return;
            }
            if (pricingSource === 'unmatched_service_config' || pricingUnmatchedServices.length) {
              warningCount++;
              const unmatched = pricingUnmatchedServices.length ? pricingUnmatchedServices : [serviceName];
              addUnmatchedService(serviceName, { date, customerName, unmatchedServices: unmatched, sourceEventId, amount });
              addIssue('unmatched_service_config', 'warning', `服務「${serviceName}」找不到系統價目表，請補定價。`, {
                date,
                customerName,
                serviceName,
                sourceEventId,
                amount,
                pricingSource,
                unmatchedServices: unmatched
              });
            }
            // Order ID 是會計唯一鍵；Event ID 只用來追蹤來源事件。
            let syncedCustomer = null;
            const directPayment = MomoCore.isDirectPayment(paymentMethod);
            const incomingTitle = MomoCore.customerTitleKey(customerName);
            const existingTitle = MomoCore.customerTitleKey(existing?.customerName);
            const keepDirectIdentity = directPayment && existing && incomingTitle && incomingTitle === existingTitle;
            if (calendarCustomerId && (!directPayment ||
                (incomingTitle && MomoCore.customerTitleKey(this.customerMap[calendarCustomerId]?.name) === incomingTitle))) {
              const referencedCustomer = this.rawCustomerMap[calendarCustomerId];
              if (!referencedCustomer) {
                skippedCount++;
                addIssue('unknown_customer_id', 'error', `Customer ID「${calendarCustomerId}」不存在，為避免扣錯同名顧客，該事件已隔離。`, {
                  date,
                  customerName,
                  customerId: calendarCustomerId,
                  serviceName,
                  sourceEventId,
                  orderId,
                  amount
                });
                return;
              }
              syncedCustomer = this.rawCustomerMap[this.resolveMergedCustomerId(referencedCustomer.id)] || referencedCustomer;
              if (!incomingTitle || MomoCore.customerTitleKey(syncedCustomer.name) !== incomingTitle) {
                warningCount++;
                addIssue('customer_id_name_mismatch', 'warning', `Calendar 姓名「${customerName}」與 Customer ID 顧客「${syncedCustomer.name}」不同，已依 Customer ID 入帳。`, {
                  date,
                  customerName,
                  customerId: calendarCustomerId,
                  serviceName,
                  sourceEventId,
                  orderId,
                  amount
                });
              }
            } else {
              const existingIdentity = existing?.customerId ? this.rawCustomerMap[existing.customerId] : null;
              const existingNameMatches = existingIdentity && (directPayment || !MomoCore.isDirectPayment(existing.paymentMethod))
                && incomingTitle && [existing.customerName, existingIdentity.name]
                .some(name => MomoCore.customerTitleKey(name) === incomingTitle);
              if (existingNameMatches) {
                syncedCustomer = this.rawCustomerMap[this.resolveMergedCustomerId(existingIdentity.id)] || existingIdentity;
              }
            }
            if (!syncedCustomer && !keepDirectIdentity && (directPayment || !calendarCustomerId)) {
              const nameMatches = this.findCustomersByName(customerName);
              if (!directPayment && nameMatches.length > 1) {
                skippedCount++;
                addIssue('ambiguous_customer_name', 'error', `顧客「${MomoCore.customerTitle(customerName)}」有多個原始帳戶；這筆涉及儲值，請在 Calendar 描述加入正確帳戶的 Customer ID。`, {
                  date, customerName, customerIds: nameMatches.map(customer => customer.id),
                  serviceName, sourceEventId, orderId, amount
                });
                return;
              } else if (nameMatches.length < 2) {
                syncedCustomer = nameMatches[0] || null;
                if (!syncedCustomer && directPayment && incomingTitle && !options.noNewCalendarCustomers && !(existing && this.isDateLocked(existing.date))) {
                  syncedCustomer = this.findOrCreateCustomer(MomoCore.customerTitle(customerName), gender);
                }
              }
            }
            if (!syncedCustomer && !directPayment) {
              skippedCount++;
              addIssue('unknown_customer_id', 'error', `儲值找不到顧客「${customerName}」的帳戶，未入帳。`, {
                date,
                customerName,
                serviceName,
                sourceEventId,
                amount
              });
              return;
            }
            const customerId = keepDirectIdentity ? (existing.customerId || null) : (syncedCustomer?.id || null);
            const bookedName = keepDirectIdentity ? existing.customerName : (syncedCustomer?.name || customerName);
            const bookedGender = keepDirectIdentity ? existing.gender : (syncedCustomer?.gender || gender);
            seenIncomingOrderIds.add(normalizedOrderId);

            if (existing && this.isDateLocked(existing.date)) {
              const lockedIncoming = {
                date,
                customerId,
                customerName: bookedName,
                gender: bookedGender,
                serviceName,
                amount,
                paymentMethod,
                cashAmount: paymentMethod === '現金＋儲值扣款' ? cashAmount : null,
                topupChannel
              };
              const lockedChangedFields = ['date', 'customerId', 'customerName', 'gender', 'serviceName', 'amount', 'paymentMethod', 'cashAmount', 'topupChannel']
                .filter(key => JSON.stringify(existing[key] ?? null) !== JSON.stringify(lockedIncoming[key] ?? null));
              if (lockedChangedFields.length) {
                skippedCount++;
                warningCount++;
                addIssue('locked_calendar_change', 'warning', `${existing.date} 已打烊鎖帳；Calendar 異動未改寫原單，請用更正單處理。`, {
                  date: existing.date,
                  incomingDate: date,
                  customerName: existing.customerName,
                  serviceName: existing.serviceName,
                  sourceEventId,
                  orderId,
                  amount,
                  fields: lockedChangedFields
                });
              } else {
                unchangedCount++;
              }
              return;
            }

            const syncedFields = {
              date,
              customerId,
              customerName: bookedName,
              gender: bookedGender,
              serviceName,
              amount,
              paymentMethod,
              cashAmount: paymentMethod === '現金＋儲值扣款' ? cashAmount : null,
              topupChannel,
              source: 'google_calendar',
              sourceEventId: sourceEventId || null,
              orderId,
              calendarStart,
              calendarEnd,
              calendarDurationMinutes,
              actualDurationMinutes,
              pricingSource,
              pricingUnmatchedServices,
              serviceConfigUpdatedAt,
              syncStatus: 'active',
              lastSyncedAt: new Date().toISOString()
            };

            if (!existing) {
              const newOrder = {
                id: `gcal_${sourceEventId}`,
                ...(options.manualCalendarOwner ? { manualCalendarOwner:options.manualCalendarOwner } : {}),
                ...syncedFields
              };
              this.orders.push(newOrder);
              changedOrderIds?.add(newOrder.id);
              bySourceEventId.set(sourceEventId, newOrder);
              byExternalOrderId.set(normalizedOrderId, newOrder);
              mergedCount++;
              addedAmount+=Number(newOrder.amount);
            } else {
              const mergedFields = {
                ...syncedFields,
                // Calendar provides scheduled occupancy, not actual chair time. Preserve
                // a manually-entered actual duration when a later sync returns null.
                actualDurationMinutes: actualDurationMinutes ?? existing.actualDurationMinutes ?? null
              };
              const changed = ['date', 'customerId', 'customerName', 'gender', 'serviceName', 'amount', 'paymentMethod', 'cashAmount', 'topupChannel', 'sourceEventId', 'orderId', 'calendarStart', 'calendarEnd', 'calendarDurationMinutes', 'actualDurationMinutes', 'pricingSource', 'pricingUnmatchedServices', 'serviceConfigUpdatedAt', 'syncStatus']
                .some(key => JSON.stringify(existing[key] ?? null) !== JSON.stringify(mergedFields[key] ?? null));
              if (changed) {
                Object.assign(existing, mergedFields);
                changedOrderIds?.add(existing.id);
              }
              bySourceEventId.set(sourceEventId, existing);
              byExternalOrderId.set(normalizedOrderId, existing);
              changed ? updatedCount++ : unchangedCount++;
            }
          });

          const cancelledSet = new Set(cancelledEventIds.map(String));
          const blankIds = new Set((options.missingDescriptionEvents || []).map(event => event.sourceEventId).filter(Boolean));
          const quarantinedSet = new Set((options.quarantinedEventIds || []).map(String));
          const quarantinedOrderSet = new Set((options.quarantinedOrderIds || [])
            .map(value => String(value || '').trim().toLocaleLowerCase('zh-TW'))
            .filter(Boolean));
          this.orders.forEach(order => {
            if (retainedOrders.has(order)) return;
            const sourceEventId = String(order.sourceEventId || '');
            const externalOrderId = String(order.orderId || '').trim().toLocaleLowerCase('zh-TW');
            const shouldDeactivate = cancelledSet.has(sourceEventId)
              || quarantinedSet.has(sourceEventId)
              || (!preserveExisting && externalOrderId && quarantinedOrderSet.has(externalOrderId));
            if (!shouldDeactivate && order.source === 'google_calendar' && order.syncStatus !== 'cancelled' && blankIds.delete(sourceEventId)) {
              warningCount++;
              addIssue('booked_description_cleared', 'warning', '這筆已入帳的預約現在沒有描述，原帳保留。請確認行事曆是否誤刪了描述。', {
                date: order.date, orderId: order.id, sourceEventId, customerName: order.customerName,
                serviceName: order.serviceName, amount: order.amount
              });
            }
            if (order.source === 'google_calendar' && sourceEventId && shouldDeactivate) {
              if (this.isDateLocked(order.date)) {
                skippedCount++;
                warningCount++;
                addIssue('cancelled_locked', 'warning', `${order.date} 已打烊鎖帳，行事曆取消事件未套用到帳本。`, {
                  date: order.date,
                  customerName: order.customerName,
                  serviceName: order.serviceName,
                  sourceEventId: order.sourceEventId,
                  orderId: order.id,
                  amount: Number(order.amount) || 0
                });
                return;
              }
              const quarantineReason = quarantinedSet.has(sourceEventId) ? 'calendar_validation_failed' : null;
              if (order.syncStatus === 'cancelled' && (order.syncQuarantineReason || null) === quarantineReason) return;
              if (order.syncStatus !== 'cancelled') cancelledCount++;
              order.syncStatus = 'cancelled';
              order.syncQuarantineReason = quarantineReason;
              order.lastSyncedAt = new Date().toISOString();
              changedOrderIds?.add(order.id);
            }
          });

          options.persist?.(changedOrderIds);
          if (!options.silent) {
            if (mergedCount || updatedCount || cancelledCount) {
              this.showToast(`同步完成：新增 ${mergedCount}、更新 ${updatedCount}、取消 ${cancelledCount} 筆`);
            } else {
              this.showToast('同步完成，行事曆資料沒有變更');
            }
          }
          return {
            received: rawOrders.length,
            merged: mergedCount,
            addedAmount,
            updated: updatedCount,
            unchanged: unchangedCount,
            cancelled: cancelledCount,
            skipped: skippedCount,
            warnings: warningCount,
            issues,
            unmatchedServices: Array.from(unmatchedServices.values())
          };
        },

        // Navigate from dashboard customer rank to CRM profile
        goToCustomerCRM(customerRef) {
          const group = this.customerDisplayGroup(customerRef, customerRef);
          const name = group?.name || String(customerRef || '');
          this.activeTab = 'crm';
          this.crmViewMode = 'customers';
          this.crmFilterMode = 'all';
          this.crmSortMode = 'lastDate';
          this.crmSearchQuery = name;
          this.expandedCrmCustomerName = group?.id || null;
          this.scrollToTopForNavigation();
        },
        switchCrmPane(pane) {
          if(!this.crmCurrentCustomer)return;
          this.crmPane=pane;
          this.crmBasicOpen=false;
          this.crmMergeOpen=false;
          this.$nextTick(()=>{
            const card=document.getElementById('crm-card-'+this.expandedCrmCustomerName);
            if(card)card.scrollTop=0;
          });
        },
        toggleCrmCustomer(customerId) {
          const shouldOpen = this.expandedCrmCustomerName !== customerId;
          this.expandedCrmCustomerName = shouldOpen ? customerId : null;
          if (shouldOpen) {
            this.$nextTick(() => {
              const card = document.getElementById(`crm-card-${customerId}`);
              if (card) card.scrollTop = 0;
            });
          }
        },
        resetCrmVisibleLimit() {
          this.crmVisibleLimit = 40;
        },
        showMoreCrmCustomers() {
          this.crmVisibleLimit = Math.min(this.crmVisibleLimit + 40, this.filteredCrmList.length);
        },
        openNewTopup() {
          this.$refs.studioDialog.close();
          if (this.resumePendingOrder()) return;
          this.resetNewOrderDraft();
          this.newOrder.customerName = this.studioQuery.trim();
          this.selectEntryMethod('儲值進帳');
          this.activeTab = 'orders';
          this.showMobileAddOrderForm = true;
        },
        selectEntryMethod(method) {
          if (method === '儲值進帳') {
            if (!this.manualPrice) this.newOrder.amount = null;
            this.newOrder.serviceName = method;
            this.newOrder.cashAmount = null;
            this.newOrder.topupChannel = '現金';
          }
          this.newOrder.paymentMethod = method;
        },
        resumePendingOrder() {
          if (!this.newOrderDraftDirty) return false;
          this.activeTab='orders';
          this.openOrdersAddForm();
          this.showToast('請先完成目前的草稿','info');
          return true;
        },
        startOrderForCustomer(cust) {
          if (this.resumePendingOrder()) return;
          this.newOrder.date = new Date().toLocaleDateString('sv-SE');
          this.newOrder.customerId = cust.profileIds?.length > 1 ? '' : (cust.profileId || cust.id);
          this.newOrder.customerName = this.rawCustomerMap[this.newOrder.customerId]?.name || cust.name;
          this.newOrder.gender = cust.gender || '女';
          this.newOrder.serviceName = cust.lastService || '';
          this.newOrder.amount = null;
          this.newOrder.paymentMethod = '現金';
          this.newOrder.cashAmount = null;
          this.newOrder.topupChannel = '現金';
          this.showMobileAddOrderForm = true;
          this.activeTab = 'orders';
          this.ordersSearchQuery = cust.name;
          this.showToast(`已帶入 ${cust.name}，可直接新增本次業績`, 'info');
          this.$nextTick(() => {
            if (this.$refs.customerNameInput) this.$refs.customerNameInput.focus();
          });
        },
        startPrepaidForCustomer(cust) {
          if (this.resumePendingOrder()) return;
          this.newOrder.date = this.operatingToday;
          const needsAccount = cust.profileIds?.length > 1 && this.crmProfileByTitleGroup[cust.id] !== cust.profileId;
          this.newOrder.customerId = needsAccount ? '' : (cust.profileId || cust.id);
          this.newOrder.customerName = this.rawCustomerMap[this.newOrder.customerId]?.name || cust.name;
          this.newOrder.gender = cust.gender || '女';
          this.newOrder.serviceName = '儲值進帳';
          this.newOrder.amount = null;
          this.newOrder.paymentMethod = '儲值進帳';
          this.newOrder.cashAmount = null;
          this.newOrder.topupChannel = '現金';
          this.showMobileAddOrderForm = true;
          this.activeTab = 'orders';
          if (needsAccount) this.showToast('請先選擇要入帳的原始儲值帳戶', 'info');
        },
        openCustomerOrders(customerRef) {
          if(this.activeTab==='crm')this.flowBack={tab:'orders',label:'返回顧客檔案',parent:this.flowBack?.query?this.flowBack:null,customer:customerRef,pane:this.crmPane,y:scrollY,inside:document.getElementById('crm-card-'+customerRef)?.scrollTop||0};
          const group = this.customerDisplayGroup(customerRef, customerRef);
          this.ordersCustomerHistoryId = group?.id || null;
          this.ordersSearchQuery = group ? '' : String(customerRef || '');
          this.ordersFilterCategory = 'All';
          this.ordersFilterPayment = 'All';
          this.activeTab = 'orders';
          this.scrollToTopForNavigation();
        },
        closeCustomerHistory() {
          this.ordersCustomerHistoryId = null;
          this.locatedOrder=null;
          this.ordersSearchQuery = '';
        },

        resetNewOrderDraft() {
          Object.assign(this.newOrder, {
            date: this.operatingToday,
            customerId: '',
            customerName: '',
            gender: '女',
            serviceName: '',
            amount: null,
            paymentMethod: '現金',
            cashAmount: null,
            topupChannel: '現金'
          });
        },
        resetNewExpenseDraft() {
          this.expenseLink='';
          this.expensePresetDefaults={category:'材料費',amount:null,notes:''};
          Object.assign(this.newExpense, {
            date: this.operatingToday,
            category: '材料費', paymentMethod:'現金',
            amount: null,
            notes: ''
          });
        },
        resetNewInventoryDraft() {
          Object.assign(this.newInventory, {
            name: '',
            stock: null,
            minStock: 3,
            notes: ''
          });
        },
        requestCloseOrderForm() {
          if (this.formActionBusy.order) return;
          if (!this.newOrderDraftDirty) {
            this.showMobileAddOrderForm = false;
            return;
          }
          const kind = this.isTopupForm ? '儲值' : '業績';
          this.showConfirm(`這筆${kind}尚未新增。確定要放棄目前輸入內容嗎？`, () => {
            this.resetNewOrderDraft();
            this.showMobileAddOrderForm = false;
          }, { title: `放棄${kind}草稿`, subtitle: '尚未新增的內容將會清除', tone: 'warning', confirmLabel: '放棄草稿' });
        },
        requestCloseExpenseForm() {
          if (!this.newExpenseDraftDirty) {
            this.resetNewExpenseDraft();
            this.showExpenseForm = false;
            return;
          }
          this.showConfirm('這筆支出尚未新增。確定要放棄目前輸入內容嗎？', () => {
            this.resetNewExpenseDraft();
            this.showExpenseForm = false;
          }, { title: '放棄支出草稿', subtitle: '尚未新增的內容將會清除', tone: 'warning', confirmLabel: '放棄草稿' });
        },
        requestCloseInventoryForm() {
          if (!this.newInventoryDraftDirty) {
            this.showInventoryForm = false;
            return;
          }
          this.showConfirm('這項商品尚未建立。確定要放棄目前輸入內容嗎？', () => {
            this.resetNewInventoryDraft();
            this.showInventoryForm = false;
          }, { title: '放棄庫存草稿', subtitle: '尚未建立的內容將會清除', tone: 'warning', confirmLabel: '放棄草稿' });
        },
        requestCloseCloseoutSheet() {
          if (!this.closeoutDraftDirty) {
            this.showCloseoutSheet = false;
            return;
          }
          this.showConfirm('打烊盤點尚未完成。確定要放棄目前輸入內容嗎？', () => {
            this.loadCloseoutFormForDate();
            this.showCloseoutSheet = false;
          }, { title: '放棄打烊草稿', subtitle: '盤點現金與備註將恢復為上次紀錄', tone: 'warning', confirmLabel: '放棄草稿' });
        },

        // Dictionary Modal Methods
        openServiceConfigModal(seedService = null) {
          this.tempServicesConfig = JSON.parse(JSON.stringify(this.servicesConfig));
          this.serviceConfigSearchQuery = '';
          const serviceName = String(seedService?.serviceName || seedService?.name || '').trim();
          if (serviceName) {
            const key = this.normalizeSyncServiceKey(serviceName);
            const exists = this.tempServicesConfig.some(service => this.normalizeSyncServiceKey(service.name) === key);
            if (!exists) {
              this.tempServicesConfig.push({
                name: serviceName,
                duration: Number(seedService.duration) || 60,
                price: Number(seedService.price) || 0
              });
            }
            this.serviceConfigSearchQuery = serviceName;
          }
          this.showSyncIssueModal = false;
          this.showServiceConfigModal = true;
        },
        closeServiceConfigModal() {
          if (this.serviceConfigHasChanges) {
            this.showConfirm('價目表有尚未儲存的修改，確定要放棄並關閉嗎？', () => {
              this.showServiceConfigModal = false;
              this.tempServicesConfig = JSON.parse(JSON.stringify(this.servicesConfig || []));
              this.serviceConfigSearchQuery = '';
            }, { title: '放棄價目表修改', subtitle: '尚未儲存的內容將會消失', tone: 'warning', confirmLabel: '放棄修改' });
            return;
          }
          this.showServiceConfigModal = false;
          this.serviceConfigSearchQuery = '';
        },
        addTempService() {
          this.serviceConfigSearchQuery = '';
          this.tempServicesConfig.unshift({ name: '', duration: 60, price: 1000 });
        },
        removeTempService(index) {
          this.tempServicesConfig.splice(index, 1);
        },
        resetServicesConfigToDefault() {
          this.showConfirm('確定要將所有服務項目重設為系統預設值嗎？目前的自訂定價與時長將被覆蓋。', () => {
            this.serviceConfigSearchQuery = '';
            this.tempServicesConfig = JSON.parse(JSON.stringify(defaultServicesConfig));
          }, { title: '重設服務價目表', subtitle: '自訂定價與標準時間將被覆蓋', tone: 'danger', confirmLabel: '重設預設值' });
        },
        async saveServicesConfig() {
          if (!this.serviceConfigHasChanges || this.formActionBusy.serviceConfig) return;
          this.formActionBusy.serviceConfig = true;
          await this.$nextTick();
          try {
          // Filter out items with empty names
          const filtered = this.tempServicesConfig.filter(s => s.name && s.name.trim()).map(service => ({
            ...service,
            name: String(service.name).trim(),
            duration: Math.round(Number(service.duration) || 0),
            price: Math.round(Number(service.price) || 0)
          }));
          if (filtered.some(service => service.duration <= 0 || service.price < 0)) {
            this.showToast('每個服務都需要正確的標準時間與非負定價', 'error', 7000);
            return;
          }
          const keys = filtered.map(service => MomoCore.normalizeServiceName(service.name));
          if (new Set(keys).size !== keys.length) {
            this.showToast('價目表有重複服務名稱（空格或全形＋視為同一項），請合併後再儲存', 'error', 8000);
            return;
          }
          const previous = MomoCore.cloneJsonValue(this.servicesConfig);
          const updatedAt = new Date().toISOString();
          this.servicesConfig = JSON.parse(JSON.stringify(filtered));
          this.tempServicesConfig = JSON.parse(JSON.stringify(filtered));
          try {
            await this.writeProtectedStorageEntries([
              ['momo_servicesConfig', JSON.stringify(this.servicesConfig)],
              ['momo_servicesConfigUpdatedAt', updatedAt]
            ]);
          } catch (error) {
            this.servicesConfig = previous;
            this.tempServicesConfig = MomoCore.cloneJsonValue(previous);
            throw error;
          }
          this.queueCloudSync();
          this.recordOperation('service_config_update', '更新服務定價', `服務項目 ${this.servicesConfig.length} 項`);
          this.showToast('服務價目表已儲存');
          } finally {
            this.formActionBusy.serviceConfig = false;
          }
        },

        // --- 損益報表 ---
        followReportScroll(){
          if(this.activeTab!=='report')return;
          const y=Math.max(0,scrollY);
          if(y>90 && Math.abs(y-this._reportY)<10)return;
          this.reportFolded=y>90 && y>this._reportY;
          this._reportY=y;
        },
        resumeReport(next,old){
          // Bounded, session-only UI history. Never hold an order or a DOM node.
          const history=this._reportHistory ||= new Map();
          const panel=document.querySelector('.momo-report-page');
          const selectors=['.report-settlement-details','.report-prepaid-panel','.day-panel details','details.day-panel','.report-caution','.report-differences'];
          if(old && panel){
            history.delete(old);
            history.set(old,{
              y:panel.querySelector('.heat-panel[open]')?0:scrollY,
              expanded:selectors.filter(s=>panel.querySelector(s)?.open),
              services:[...this.openServices],limit:this.yieldLimit,missing:this.showMissingTimes,
              quarter:this.heatQuarter,curve:this.curveIndex,
              options:this.showYieldOptions,prepaid:this.reportShowPrepaidDetails,
              min:this.reportYieldMinCount,sort:this.reportYieldSort
            });
            if(history.size>9)history.delete(history.keys().next().value);
          }
          this.reportFolded=false;
          this.heatOpen=false;
          if(!next)return;
          const saved=history.get(next);
          this.openServices=new Set(saved?.services);
          this.yieldLimit=saved?.limit || 25;
          this.showMissingTimes=!!saved?.missing;
          this.showYieldOptions=!!saved?.options;
          this.reportShowPrepaidDetails=!!saved?.prepaid;
          if(this.reportViewMode==='yield' && saved){
            this.reportYieldSort=saved.sort;
            this.reportYieldMinCount=saved.min;
          }
          if(this.annualNavigation){
            this.curveIndex=saved?.curve ?? Number(this.reportSettlementMonth)-1;
            this.heatQuarter=saved?.quarter || Math.ceil(Number(this.operatingToday.slice(5,7))/3);
          }
          const returning=this._flowRestore?.reportRow;
          this.$nextTick(()=>{
            if(next!==this.reportLocation)return;
            this.reportHeaderHeight=document.querySelector('.momo-app-header')?.offsetHeight || 64;
            const page=document.querySelector('.momo-report-page');
            for(const s of selectors){
              const el=page?.querySelector(s);
              if(el)el.open=!!saved?.expanded.includes(s);
            }
            if(!returning && (old || saved)){
              const y=this._fromCurve ? 0 : saved?.y || 0;
              const restore=()=>{
                if(this.reportLocation!==next)return;
                this._reportY=y;
                window.scrollTo({top:y,behavior:'instant'});
              };
              if(y>0)requestAnimationFrame(()=>requestAnimationFrame(restore));
              else restore();
            }
            this._fromCurve=false;
          });
        },
        setReportViewMode(mode) {
          const nextMode = ['annual', 'yield'].includes(mode) ? mode : 'monthly';
          if (nextMode === 'monthly' && this.selectedMonth === 'All') this.selectedMonth = this.lastMonthlySelection || this.reportSettlementMonth;
          if (nextMode === this.reportViewMode) return;
          this.reportViewMode = nextMode;
        },
        markService(name,open){
          if(open)this.openServices.add(name);
          else this.openServices.delete(name);
        },
        isEstimatedMonth(month){
          return this.missingSalaryMonths.includes(this.selectedYear+'-'+String(month).padStart(2,'0'));
        },
        inspectCurve(e){
          if(!e.isPrimary || e.button>0)return;
          const svg=e.currentTarget;
          if(e.type==='pointerdown'){
            this._curveStart={id:e.pointerId,x:e.clientX,y:e.clientY};
            svg.setPointerCapture(e.pointerId);
          }
          const start=this._curveStart;
          if(start && Math.hypot(e.clientX-start.x,e.clientY-start.y)>6)start.dragged=true;
          if(e.type==='pointercancel'){this._curveStart=null;return;}
          const box=svg.getBoundingClientRect();
          const x=(e.clientX-box.left)*600/box.width;
          this.curveIndex=Math.max(0,Math.min(11,Math.round((x-40)*11/535)));
          if(e.type==='pointerup'){
            this._curveStart=null;
            if(start?.id===e.pointerId && !start.dragged)this.viewCurveMonth();
          }
        },
        viewCurveMonth(){
          this._fromCurve=true;
          this.selectedMonth=String(this.curveIndex+1).padStart(2,'0');
          this.setReportViewMode('monthly');
          this.scrollToTopForNavigation();
        },
        openReportMonth(month) {
          this.flowBack={tab:'orders',label:'返回年度明細',year:this.selectedYear,month:this.selectedMonth,y:scrollY,reportRow:+month};
          this.ordersCustomerHistoryId = null;
          this.locatedOrder = null;
          this.clearOrdersFilters();
          this.collapsedOrderDates = {};
          this.selectedMonth = String(month).padStart(2, '0');
          this.activeTab = 'orders';
          this.scrollToTopForNavigation();
        },
        requestMonthlySettlementExport() {
          const summary = this.monthlySettlementSummary;
          const statusMessage = summary.settlementBasis;
          this.showConfirm(
            `${summary.label}\n\n服務營收：NT$ ${this.formatNumber(summary.serviceRevenue)}\n淨利：NT$ ${this.formatNumber(summary.netProfit)}\n\n${statusMessage}`,
            () => this.exportMonthlySettlementReport(),
            {
              title: '匯出正式月結',
              subtitle: '依本月帳務資料匯出',
              tone: 'info',
              confirmLabel: '確認匯出',
              loadingLabel: '準備報表中…'
            }
          );
        },
        exportMonthlySettlementReport() {
          const s = this.monthlySettlementSummary;
          const p = this.monthlyPrepaidReconciliation;
          const completeness = this.monthlyReportCompleteness;
          const comparison = Object.fromEntries(this.monthlyOperationsSummary.cards.map(card => [card.key, card.detail]));
          const sections = [
            {
              title: `帳務完整度與本月營運 ${s.label}`,
              headers: ['項目', '數值'],
              rows: [
                ['月結狀態', completeness.label],
                ...completeness.items.map(item => [item.label, `${item.value}｜${item.detail}`]),
                ['營業額比較', comparison.revenue],
                ['服務筆數比較', comparison.orders],
                ['平均客單比較', comparison.ticket],
                ['時間產值(NT$/hr)', this.settlementYieldSummary.average || ''],
                ['實際工時覆蓋率', `${this.settlementYieldSummary.actualCoverage}%`]
              ]
            },
            {
              title: `正式月結摘要 ${s.label}`,
              headers: ['項目', '數值'],
              rows: [
                ['月份', s.label],
                ['報表口徑', '完整月結資料，不受畫面篩選影響；依帳務明細計算，已鎖帳日期沿用固定快照'],
                ['月結來源', s.settlementBasis],
                ['營業額(NT$)', s.serviceRevenue],
                ['服務筆數', s.ordersCount],
                ['來店顧客數（當月不重複）', this.settlementAttendance.count],
                ['人數說明', this.settlementAttendance.note || '同一位顧客當月只計一次，不含純儲值進帳及更正單'],
                ['平均客單(NT$)', s.avgTicket],
                ['現金入帳(NT$)', s.cashIn],
                ['轉帳入帳(NT$)', s.transferIn],
                ['現金服務(NT$)', s.cash],
                ['現金儲值(NT$)', s.cashPrepaidIn],
                ['轉帳服務(NT$)', s.transfer],
                ['轉帳儲值(NT$)', s.transferPrepaidIn],
                ['儲值扣款(NT$)', s.prepaidOut],
                ['儲值進帳(NT$)', s.prepaidIn],
                ['支出(NT$)', s.expenses],
                ['淨利(NT$)', s.netProfit],
                ['淨利率',this.marginText(s.serviceRevenue,s.expenses,s.netProfit)],
                ['有資料日期', s.businessDays],
                ['快照天數', s.snapshotDays],
                ['帳務明細天數', s.liveDays]
              ]
            },
            {
              title: '每日月結口徑',
              headers: ['日期', '資料來源', '營業額(NT$)', '現金服務(NT$)', '轉帳服務(NT$)', '儲值扣款(NT$)', '儲值進帳(NT$)', '支出(NT$)', '淨利(NT$)', '服務筆數', '儲值筆數', '打烊時間', '備註'],
              rows: s.dailyRows.map(day => [
                day.date,
                day.sourceLabel,
                day.serviceRevenue,
                day.cash,
                day.transfer,
                day.prepaidOut,
                day.prepaidIn,
                day.expenses,
                day.netProfit,
                day.serviceOrdersCount,
                day.topupCount,
                day.completedAt ? this.formatDateTime(day.completedAt) : '',
                day.note || ''
              ])
            },
            {
              title: '儲值期間對帳總表',
              headers: ['項目', '金額或數量'],
              rows: [
                ['期初儲值餘額(NT$)', p.openingBalance],
                ['本期儲值進帳(NT$)', p.topupIn],
                ['本期儲值扣款(NT$)', p.debitOut],
                ['調整/沖銷(NT$)', p.adjustments],
                ['期末儲值餘額(NT$)', p.closingBalance],
                ['對帳公式', `${p.openingBalance} + ${p.topupIn} - ${p.debitOut} + ${p.adjustments} = ${p.closingBalance}`],
                ['對帳狀態', p.balanced ? '平衡' : '需檢查'],
                ['進帳筆數', p.topupCount],
                ['扣款筆數', p.debitCount],
                ['調整/沖銷筆數', p.adjustmentCount]
              ]
            },
            {
              title: '儲值顧客明細',
              headers: ['顧客ID', '顧客姓名', '期初(NT$)', '本期進帳(NT$)', '本期扣款(NT$)', '調整/沖銷(NT$)', '期末(NT$)'],
              rows: p.customerRows.map(row => [
                row.customerId,
                row.customerName,
                row.openingBalance,
                row.topupIn,
                row.debitOut,
                row.adjustments,
                row.closingBalance
              ])
            },
            {
              title: '完整業績明細',
              headers: ['日期', '顧客姓名', '服務項目', '服務分類', '金額(NT$)', '付款方式', '儲值收款方式', '現金金額(NT$)', '儲值扣款(NT$)', '列入營業額', '預估分鐘', '實際分鐘', '實際每小時產值'],
              rows: this.settlementOrders.map(order => {
                const amount = Number(order.amount) || 0;
                const actualMinutes = this.getOrderActualMinutes(order);
                return [
                  order.date,
                  order.customerName,
                  order.serviceName,
                  order.category || this.classifyCategory(order.serviceName),
                  amount,
                  order.paymentMethod,
                  order.paymentMethod === '儲值進帳' ? this.getTopupChannel(order) : '',
                  order.paymentMethod === '現金＋儲值扣款' ? this.getMixedCashAmount(order) : (order.paymentMethod === '現金' ? amount : 0),
                  order.paymentMethod === '現金＋儲值扣款' ? this.getMixedPrepaidAmount(order) : (order.paymentMethod === '儲值扣款' ? amount : 0),
                  order.paymentMethod !== '儲值進帳' ? '是' : '否',
                  this.getServiceMinutes(order.serviceName) || '',
                  actualMinutes || '',
                  actualMinutes ? Math.round(amount / (actualMinutes / 60)) : ''
                ];
              })
            },
            {
              title: '支出明細',
              headers: ['日期', '支出分類', '付款來源', '金額(NT$)', '備註'],
              rows: this.settlementExpenses.map(expense => [
                expense.date,
                expense.category,
                MomoCore.normalizeExpensePaymentMethod(expense.paymentMethod),
                expense.amount,
                expense.notes || ''
              ])
            },
            {
              title: '時間產值分析',
              headers: ['服務項目', '筆數', '總額(NT$)', '平均客單(NT$)', '平均工時(分)', '實際工時(hr)', '標準工時(hr)', '每小時產值(NT$)', '實際每小時(NT$)', '標準每小時(NT$)', '標準差異(分)', '覆蓋率', '資料口徑'],
              rows: this.settlementServiceYieldRows.map(row => [
                row.serviceName,
                row.count,
                row.totalAmount,
                row.averageAmount,
                row.averageMinutes,
                this.formatHours(row.actualHours),
                this.formatHours(row.totalHours),
                row.yieldPerHour || '',
                row.actualYieldPerHour || '',
                row.standardYieldPerHour || '',
                row.durationDeltaMinutes === null ? '' : row.durationDeltaMinutes,
                `${row.actualCoverage}%`,
                row.timeBasisLabel
              ])
            }
          ];
          this.downloadSectionedCSV(`MOMO正式月結_${s.year}-${s.month}.csv`, sections);
          this.recordOperation('monthly_settlement_export', '匯出正式月結', `${s.label} · 營業額 NT$ ${this.formatNumber(s.serviceRevenue)} · 淨利 NT$ ${this.formatNumber(s.netProfit)}`, { year: s.year, month: s.month });
          this.showToast(`${s.label} 正式月結 CSV 已匯出`);
        },
        exportAnnualReport() {
          const headers = ['月份', '收入(NT$)', '支出(NT$)', '淨利(NT$)', '淨利率', '服務人次', '資料狀態'];
          const rows = this.annualMonthlyData.map(m => [
            m.label,
            m.revenue || 0,
            m.expenses || 0,
            m.net || 0,
            this.marginText(m.revenue,m.expenses,m.net),
            m.count || 0,
            this.costWarning(this.selectedYear+'-'+String(m.month).padStart(2,'0')) || (m.revenue > 0 && m.expenses === 0 ? '支出為 0，淨利率待確認' : m.revenue > 0 ? '已包含支出資料' : '尚無資料')
          ]);
          rows.push(['全年合計',
            this.annualSummary.totalRevenue,
            this.annualSummary.totalExpenses,
            this.annualSummary.netProfit,
            this.marginText(this.annualSummary.totalRevenue,this.annualSummary.totalExpenses,this.annualSummary.netProfit),
            this.annualMonthlyData.reduce((s, m) => s + m.count, 0),
            this.annualCostStatus || (this.annualSummary.totalRevenue > 0 && this.annualSummary.totalExpenses === 0 ? '全年支出為 0，淨利率待確認' : '已包含支出資料')
          ]);
          this.downloadSectionedCSV(`MOMO損益報表_${this.selectedYear}年.csv`, [{
            title: `${this.selectedYear} 年 年度損益報表`,
            headers,
            rows
          }]);
          this.showToast(`${this.selectedYear} 年度損益報表已匯出`);
        },
        exportAnnualReportCSV() {
          return this.exportAnnualReport();
        },
        exportServiceYieldCSV() {
          const headers = [
            '排行',
            '服務項目',
            '筆數',
            '總營收(NT$)',
            '平均客單(NT$)',
            '平均工時(分)',
            '每小時產值(NT$)',
            '實際每小時(NT$)',
            '標準每小時(NT$)',
            '實際工時(hr)',
            '標準工時(hr)',
            '實際工時覆蓋率',
            '標準差異(分)',
            '標準差異%',
            '效率等級',
            '資料可信度',
            '資料口徑'
          ];
          const rows = this.reportServiceYieldRows.map((row, index) => [
            index + 1,
            row.serviceName,
            row.count,
            row.totalAmount,
            row.averageAmount,
            row.averageMinutes,
            row.yieldPerHour,
            row.actualYieldPerHour || '',
            row.standardYieldPerHour || '',
            this.formatHours(row.actualHours),
            this.formatHours(row.totalHours),
            `${row.actualCoverage}%`,
            row.durationDeltaMinutes === null ? '' : row.durationDeltaMinutes,
            row.durationDeltaPercent === null ? '' : `${row.durationDeltaPercent}%`,
            row.level,
            row.confidenceLabel,
            row.timeBasisLabel
          ]);
          this.downloadCSV(`MOMO服務時間產值排行_${this.yieldPeriod}.csv`, headers, rows);
          this.showToast('服務時間產值排行 CSV 已匯出');
        },

        // --- 薪水匯入 ---
        importMomoSalary() {
          if (this.autoSalaryEnabled || this.selectedMonth === 'All' || this.ledgerKpis.momoSalary === 0) return;

          const year  = this.selectedYear;
          const month = String(this.selectedMonth).padStart(2, '0');
          const salary = this.ledgerKpis.momoSalary;
          const revenue = this.ledgerKpis.revenue;
          const date = `${year}-${month}-01`;
          if (!this.assertDateUnlocked(date)) return;
          const salaryId = `salary_${year}${month}`;

          // 只更新系統產生的固定 ID，保留使用者手動新增的薪資紀錄。
          const existing = this.expenses.find(e => e.id === salaryId);

          const doImport = () => {
            const result = MomoCore.upsertGeneratedSalaryExpense(this.expenses, {
              year,
              month,
              salary,
              revenue
            });
            this.expenses = result.expenses;
            this.saveExpenses();
            this.showExpenseForm = false;
            this.showToast(`薪水 NT$ ${salary.toLocaleString()} 已寫入 ${parseInt(month)} 月支出！`);
          };

          if (existing) {
            this.showConfirm(
              `${parseInt(month)} 月已有系統薪資紀錄（NT$ ${existing.amount.toLocaleString()}），確定要用本月最新業績重新計算嗎？手動薪資紀錄不會被刪除。`,
              doImport,
              { title: '更新本月薪資支出', subtitle: '現有薪資紀錄將被最新計算取代', tone: 'warning', confirmLabel: '重新計算並覆蓋' }
            );
          } else {
            doImport();
          }
        },

        // --- Tab 2: Orders CRUD ---
        addOrder() {
          if (this.formActionBusy.order) return false;
          if (this.rejectMisclassifiedTopup(this.newOrder)) return false;
          if (!this.assertDateUnlocked(this.newOrder.date)) return;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(this.newOrder.date || '')) || this.newOrder.date > this.todayDate) {
            this.showToast('業績日期不可晚於今天；未完成預約不會提前入帳', 'error', 6000);
            return;
          }
          const totalAmount = Number(this.newOrder.amount) || 0;
          const cashAmount = Number(this.newOrder.cashAmount) || 0;
          const serviceName = String(this.newOrder.serviceName || '').trim();
          if (!serviceName) {
            this.showToast('請輸入服務內容', 'error');
            return;
          }
          if (totalAmount <= 0) {
            this.showToast('金額必須大於 0', 'error');
            return;
          }
          if (this.newOrder.paymentMethod === '儲值進帳' && !['現金', '轉帳'].includes(this.newOrder.topupChannel)) {
            this.showToast('請選擇儲值收款方式：現金或轉帳', 'error');
            return;
          }
          if (this.newOrder.paymentMethod === '現金＋儲值扣款' && (cashAmount <= 0 || cashAmount >= totalAmount)) {
            this.showToast('混合付款的現金金額必須大於 0，且小於消費總額', 'error', 5000);
            return;
          }
          const selectedCustomer = this.customerMap[this.newOrder.customerId];
          const sameNameCustomers = selectedCustomer ? [] : this.findCustomersByName(this.newOrder.customerName);
          if (!MomoCore.isDirectPayment(this.newOrder.paymentMethod) && !selectedCustomer && sameNameCustomers.length > 1) {
            this.showToast(`找到 ${sameNameCustomers.length} 位同名顧客，請從清單選擇正確顧客；儲值扣款不會猜測綁定`, 'error', 8000);
            return;
          }
          const existingCustomer = selectedCustomer
            || sameNameCustomers[0] || null;
          const warnings = this.collectNewOrderWarnings(existingCustomer, totalAmount, cashAmount, serviceName, { includeAmountAdvisory: false });
          if (warnings.length) {
            this.showConfirm(`新增前請確認：\n\n${warnings.join('\n')}\n\n仍要寫入這筆業績嗎？`, () => this.createOrderFromForm(), {
              title: '業績內容需要確認',
              subtitle: '系統偵測到可能影響對帳的內容',
              tone: 'warning',
              confirmLabel: '仍要新增'
            });
            return;
          }
          return this.createOrderFromForm();
        },
        collectNewOrderWarnings(customer, totalAmount, cashAmount, serviceName, { includeAmountAdvisory = true } = {}) {
          const warnings = [];
          const date = this.newOrder.date;
          const normalizedName = this.normalizeCustomerName(customer?.name || this.newOrder.customerName);
          const duplicate = this.orders.find(order => {
            if (!this.isOrderActive(order) || order.date !== date) return false;
            const sameCustomer = order.customerId && customer?.id
              ? this.resolveMergedCustomerId(order.customerId) === this.resolveMergedCustomerId(customer.id)
              : this.normalizeCustomerName(order.customerName) === normalizedName;
            return sameCustomer
              && String(order.serviceName || '').trim() === serviceName
              && Number(order.amount || 0) === totalAmount;
          });
          if (duplicate && !MomoCore.isDirectPayment(this.newOrder.paymentMethod)) warnings.push(`・疑似重複：${date} ${customer?.name || this.newOrder.customerName}／${serviceName}／NT$ ${this.formatNumber(totalAmount)}`);
          if (includeAmountAdvisory && totalAmount >= 20000) warnings.push(`・金額偏高：NT$ ${this.formatNumber(totalAmount)}，請確認沒有多打一個 0`);

          const prepaidUse = this.newOrder.paymentMethod === '儲值扣款'
            ? totalAmount
            : this.newOrder.paymentMethod === '現金＋儲值扣款'
              ? Math.max(0, totalAmount - cashAmount)
              : 0;
          if (prepaidUse > 0) {
            if (!customer?.id) {
              warnings.push('・此筆會扣儲值，但目前尚未對應到既有顧客');
            } else {
              const balance = Number(this.prepaidTotalsByCustomer?.[customer.id]?.balance || 0);
              if (balance < prepaidUse) warnings.push(`・儲值餘額不足：目前 NT$ ${this.formatNumber(balance)}，本次需扣 NT$ ${this.formatNumber(prepaidUse)}`);
            }
          }
          return warnings;
        },
        async createOrderFromForm() {
          if (this.formActionBusy.order) return false;
          this.formActionBusy.order = true;
          const draft = { ...this.newOrder };
          let archive, original;
          try {
            await this.$nextTick();
            if (this.deviceRecoveryBusy) throw new Error('這台裝置正在還原，請稍後再新增');
            archive = await this.prepareManualOrderWriteJournal();
            if ((this.authUser?.id || null) !== archive.owner || this.deviceRecoveryBusy
              || Object.keys(draft).some(key => draft[key] !== this.newOrder[key])) {
              throw new Error('裝置、登入或草稿剛有變動，這次未寫入，請確認後重按新增');
            }
            if (!this.assertDateUnlocked(draft.date)) return false;

            // Customer and prepaid reconciliation may update rows in place. Stage copies
            // so the live books can be put back exactly if any part of this save fails.
            original = { orders: this.orders, customers: this.customers, prepaidLedger: this.prepaidLedger };
            this.orders = this.orders.map(order => ({ ...order }));
            this.customers = this.customers.map(customer => ({ ...customer }));
            this.prepaidLedger = [...this.prepaidLedger];
            const selectedCustomer = this.customerMap[draft.customerId];
            const directPayment = MomoCore.isDirectPayment(draft.paymentMethod);
            const directMatches = directPayment ? this.findCustomersByName(draft.customerName) : [];
            const customer = directPayment
              ? (directMatches.length === 1 ? directMatches[0]
                : directMatches.length === 0 && MomoCore.customerTitleKey(draft.customerName)
                  ? this.findOrCreateCustomer(MomoCore.customerTitle(draft.customerName), draft.gender) : null)
              : (selectedCustomer || this.findOrCreateCustomer(draft.customerName, draft.gender));
            if (!customer && !(directPayment && draft.customerName.trim())) throw new Error('請輸入有效的顧客姓名');
            const id = 'ord_' + Math.random().toString(36).substr(2, 9);
            const order = {
              id, createdAt:new Date().toISOString(), date: draft.date, customerId: customer?.id || null,
              customerName: customer?.name || draft.customerName.trim(), gender: customer?.gender || draft.gender,
              serviceName: draft.serviceName.trim(), amount: Number(draft.amount) || 0, paymentMethod: draft.paymentMethod,
              cashAmount: draft.paymentMethod === '現金＋儲值扣款' ? (Number(draft.cashAmount) || 0) : null,
              topupChannel: draft.paymentMethod === '儲值進帳' ? draft.topupChannel : null
            };
            this.orders.push(order);
            this.reconcilePrepaidLedger();
            const log = this.makeOperationLog('order_create', '新增業績',
              `${order.date} ${order.customerName} ${order.serviceName} · NT$ ${this.formatNumber(order.amount)}`, { orderId: id });
            const operationLogs = [log, ...(Array.isArray(this.operationLogs) ? this.operationLogs : [])].slice(0, 300);
            const entries = [
              ['momo_orders', JSON.stringify(this.orders)],
              ['momo_customers', JSON.stringify(this.customers)],
              ['momo_prepaidLedger', JSON.stringify(this.prepaidLedger)],
              ['momo_data_schema_version', String(this.dataSchemaVersion)],
              ['momo_operation_logs', JSON.stringify(operationLogs)]
            ];
            const pending = this.cloudLastSync && !this.cloudApplying && !this.cloudRestorePending
              ? { at: new Date().toISOString(), reason: 'local_change', ownerId: archive.owner || this.rowDeletionOwner() } : null;
            if (pending) entries.push(['momo_cloud_pending_write', JSON.stringify(pending)]);
            this.commitDeviceReplacement(entries, archive);
            original = null; // From here on the entire local transaction has committed.
            this.operationLogs = operationLogs;
            if (pending) this.cloudPendingWrite = pending;
            Object.assign(this.newOrder, { customerId: '', customerName: '', serviceName: '', amount: null,
              paymentMethod: '現金', cashAmount: null, topupChannel: '現金' });
            const topup = order.paymentMethod === '儲值進帳';
            const keepAdding = !topup && this.continueAddingOrders;
            if (!keepAdding) this.newOrder.date=this.operatingToday;
            if (!keepAdding) this.flashRow(order.id);
            this.showMobileAddOrderForm = keepAdding;
            if (keepAdding) this.$nextTick(() => this.$refs.customerNameInput?.focus());
            this.activeTab = 'orders';
            try {
              this.queueCloudSync(1200, { pendingStored: Boolean(pending) });
              const pendingUpload=this.manualCloudMode && this.manualChangesPending;
              this.showToast(topup
                ? `${order.customerName} 儲值成功 · 餘額 NT$ ${this.formatNumber(this.prepaidTotalsByCustomer[order.customerId]?.balance || 0)}${pendingUpload?' · 待上傳':''}`
                : pendingUpload ? '已存本機，待上傳' : '業績新增成功');
            } catch (error) {
              console.warn('Manual order saved; could not start cloud sync:', error);
              this.showToast('業績已存到這台裝置；雲端同步稍後再確認', 'warning', 7500);
            }
            return true;
          } catch (error) {
            if (original) Object.assign(this, original);
            this.showToast(`業績未新增：${error?.message || '未完成，請稍後再試'}`, 'error', 9000);
            return false;
          } finally {
            if (archive) this.releaseTemporaryWriteJournal(archive.id);
            this.formActionBusy.order = false;
          }
        },
        orderDeletionProperties(row) {
          return Object.fromEntries(Object.keys(row || {}).filter(key => key !== 'version').sort().map(key => [key, row[key]]));
        },
        async commitOrderDeletion(before, owner, applyDeletion) {
          if (this.formActionBusy.order || this.deviceRecoveryBusy) throw new Error('正在儲存或還原，請稍後再試');
          if ((this.authUser?.id || null) !== owner) throw new Error('登入帳號已變更，請重新確認');
          this.formActionBusy.order = true;
          let archive, original;
          try {
            archive = await this.prepareOrderDeletionWriteJournal();
            const current = this.orders.find(order => order.id === before.id);
            if ((this.authUser?.id || null) !== owner || archive.owner !== owner || this.deviceRecoveryBusy
              || !current || current.syncStatus === 'cancelled' || JSON.stringify(this.orderDeletionProperties(current)) !== JSON.stringify(this.orderDeletionProperties(before)))
              throw new Error('帳目或登入狀態已變更，這次沒有刪除，請重新確認');
            const entriesFor = logs => [
              ['momo_orders', this.orders], ['momo_customers', this.customers],
              ['momo_prepaidLedger', this.prepaidLedger], ['momo_operation_logs', logs]
            ];
            const saved = new Map(archive.previous);
            if (entriesFor(this.operationLogs).some(([key, rows]) => {
              const raw = saved.get(key) ?? '[]';
              if (JSON.stringify(rows) === raw) return false;
              // The last upload can advance a row's version in memory without changing any stored business fields.
              if (key !== 'momo_orders' && key !== 'momo_customers') return true;
              const previous = safeParse(raw, null);
              if (!Array.isArray(previous)) return true;
              const stripVersion = rows => JSON.stringify(rows.map(this.orderDeletionProperties));
              return stripVersion(rows) !== stripVersion(previous);
            }))
              throw new Error('這台裝置的本機帳目有變更，這次沒有刪除，請重新開啟後再試');

            // Reconciliation may update rows in place; keep the live objects intact until commit.
            original = { orders: this.orders, customers: this.customers, prepaidLedger: this.prepaidLedger };
            this.orders = this.orders.map(order => ({ ...order }));
            this.customers = this.customers.map(customer => ({ ...customer }));
            this.prepaidLedger = [...this.prepaidLedger];
            const { log, message } = applyDeletion(this.orders.find(order => order.id === before.id));
            const deletionIds = new Set(log.action === 'locked_order_delete_correction_slip' ? log.meta.correctionOrderIds : [before.id]);
            this.reconcilePrepaidLedger(deletionIds);
            const operationLogs = [log, ...this.operationLogs].slice(0, 300);
            const entries = entriesFor(operationLogs).map(([key, rows]) => [key, JSON.stringify(rows)]);
            entries.push(['momo_data_schema_version', String(this.dataSchemaVersion)]);
            const pending = this.cloudLastSync && !this.cloudApplying && !this.cloudRestorePending
              ? { at: new Date().toISOString(), reason: 'local_change', ownerId: archive.owner || this.rowDeletionOwner() } : null;
            if (pending) entries.push(['momo_cloud_pending_write', JSON.stringify(pending)]);
            this.commitDeviceReplacement(entries, archive);
            original = null;
            this.operationLogs = operationLogs;
            if (pending) this.cloudPendingWrite = pending;
            if (this.expandedOrderId === before.id) this.expandedOrderId = null;
            this.clearOrderDraft(before.id);
            try {
              this.queueCloudSync(1200, { pendingStored: Boolean(pending) });
              this.showToast(message);
            } catch (error) {
              console.warn('Order deletion saved; could not start follow-up work:', error);
              this.showToast('操作已存到這台裝置；雲端同步或備份稍後再確認', 'warning', 7500);
            }
          } catch (error) {
            if (original) Object.assign(this, original);
            throw error;
          } finally {
            if (archive) this.releaseTemporaryWriteJournal(archive.id);
            this.formActionBusy.order = false;
          }
        },
        deleteOrder(id) {
          const order = this.orders.find(o => o.id === id);
          if (!order || this.formActionBusy.order) return;
          if (this.isDateLocked(order?.date)) {
            this.createLockedOrderDeleteCorrection(order);
            return;
          }
          if (!this.assertDateUnlocked(order?.date)) return;
          const before = MomoCore.cloneJsonValue(order);
          const owner = this.authUser?.id || null;
          this.showConfirm('確定要刪除這筆業績紀錄嗎？系統會保留稽核資料並自動沖回相關儲值分錄。',
            () => this.commitOrderDeletion(before, owner, current => {
              if (this.isDateLocked(current.date)) throw new Error('此日期剛被鎖帳，請重新操作以建立沖銷單');
              current.syncStatus = 'cancelled';
              current.deletedAt = new Date().toISOString();
              current.updatedAt = current.deletedAt;
              const log = this.makeOperationLog('order_delete', '刪除業績（保留稽核）',
                `${before.date || ''} ${before.customerName || ''} ${before.serviceName || ''} · NT$ ${this.formatNumber(before.amount || 0)}`, { orderId: id });
              return { log, message: '業績已刪除' };
            }),
            { title: '刪除業績紀錄', subtitle: `${order.date || ''} ${order.customerName || ''} · 原資料保留供稽核`.trim(),
              tone: 'danger', confirmLabel: '刪除業績', loadingLabel: '刪除中…' });
        },
        openOrdersAddForm() {
          this.showMobileAddOrderForm = true;
          this.$nextTick(() => this.$refs.customerNameInput?.focus());
        },
        clearOrdersFilters() {
          this.ordersSearchQuery = '';
          this.ordersFilterCategory = 'All';
          this.ordersFilterPayment = 'All';
        },
        showMoreOrderDays() {
          this.ordersVisibleDayCount = Math.min(this.groupedOrders.length, this.ordersVisibleDayCount + ORDERS_PAGE_DAY_BATCH);
        },
        toggleOrderDate(date) {
          this.collapsedOrderDates = {
            ...this.collapsedOrderDates,
            [date]: !this.collapsedOrderDates[date]
          };
        },
        toggleOrderEditor(id) {
          if (this.expandedOrderId === id) {
            if(!this.orderDraftHasChanges(this.orders.find(o=>o.id===id))) this.clearOrderDraft(id);
            this.expandedOrderId = null;
            return;
          }
          const order = this.orders.find(item => item.id === id);
          if (order) this.beginOrderDraft(order);
          this.expandedOrderId = id;
        },

        // --- Tab 3: Expenses CRUD ---
        async addExpense() {
          if (this.formActionBusy.expense) return;
          this.formActionBusy.expense = true;
          await this.$nextTick();
          try {
          if (!Number.isSafeInteger(this.newExpense.amount) || this.newExpense.amount<=0) {
            this.showToast('支出金額請填正整數；本月免繳請至固定支出明細設定','error');return;
          }
          if (!this.assertDateUnlocked(this.newExpense.date)) return;
          const linked=this.matchingFixed.find(e=>e.id===this.expenseLink);
          if(!this.expensePresetDefaults && !linked){
            this.showToast('固定支出已變更，請關閉表單後重新核對','warning');return;
          }
          if(this.expenseLink && this.expenseLink!=='extra' && !linked){
            this.expenseLink='';this.showToast('固定支出已變更，請重新核對','warning');return;
          }
          if(this.matchingFixed.length && !this.expenseLink){this.showToast('請選擇付款項目或另記一筆','info');return;}
          if(linked && this.expenses.some(e=>e.id===linked.id)) return;
          const id = linked?.id || (this.expenseLink==='extra'?'extra_exp_':'exp_') + Math.random().toString(36).substr(2, 9);
          const expense = {
            id,
            date: this.newExpense.date,
            category: this.newExpense.category,
            amount: Number(this.newExpense.amount) || 0,
            paymentMethod: MomoCore.normalizeExpensePaymentMethod(this.newExpense.paymentMethod),
            notes: this.newExpense.notes.trim() || linked?.notes || ''
          };
          this.expenses.push(expense);

          this.saveExpenses();
          this.recordOperation('expense_create', '新增支出', `${expense.date} ${expense.category} · ${expense.paymentMethod} NT$ ${this.formatNumber(expense.amount)}`, { expenseId: id });
          this.flashRow(id);
          this.showToast(this.manualCloudMode && this.manualChangesPending ? '已存本機，待上傳' : '支出新增成功！');

          this.resetNewExpenseDraft();
          this.showExpenseForm = false;
          } finally {
            this.formActionBusy.expense = false;
          }
        },
        readRowDeletionQueue() {
          const raw = localStorage.getItem(ROW_DELETE_QUEUE_KEY);
          const queue = raw === null ? [] : safeParse(raw, null);
          if (!Array.isArray(queue) || queue.some(row => !row?.id || !row.owner || !['expenses', 'inventory'].includes(row.table || 'expenses') ||
            ((row.table || 'expenses') === 'expenses' && !row.date) ||
            !['pending', 'review'].includes(row.state) || (row.version !== null && (!Number.isSafeInteger(row.version) || row.version < 1)))) {
            throw new Error('待同步刪除清單無法讀取，原資料保留。');
          }
          return queue;
        },
        pendingRowDeletionIds(owner, table, includeReceipts = false) {
          const queue = this.readRowDeletionQueue();
          return new Set([...queue.filter(row => row.owner === owner && (row.table || 'expenses') === table).map(row => row.id),
            ...(includeReceipts ? (this.rowDeletionReceipts.get(`${owner}|${table}`) || []) : [])]);
        },
        cloudExpenseLocalRow(row) {
          return { id: row.id, date: row.expense_date, category: row.category,
            amount: Number(row.amount) || 0, paymentMethod: MomoCore.normalizeExpensePaymentMethod(row.payment_method),
            notes: row.notes || '', version: Number(row.version) || 1 };
        },
        cloudInventoryLocalRow(row, minStock) {
          return { id: row.id, name: row.name, stock: Number(row.stock) || 0,
            minStock: Math.max(1, Math.round(Number(minStock) || 3)), notes: row.notes || '', version: Number(row.version) || 1 };
        },
        rowDeletionOwner() {
          const current = this.authUser?.id;
          if (current && (this.cloudReady || localStorage.getItem(this.cloudMigrationKey()) === '1')) return current;
          const owners = Object.keys(localStorage).filter(key => key.startsWith('momo_cloud_migrated_') && localStorage.getItem(key) === '1');
          if (owners.length === 1 && (!current || owners[0] === this.cloudMigrationKey())) return owners[0].slice('momo_cloud_migrated_'.length);
          if (current && !this.cloudLastSync && this.cloudReceiveReview) return current;
          return null;
        },
        async commitRowDeletionChange(table, nextRows, nextQueue, validate) {
          const inventory = table === 'inventory';
          const keys = inventory ? INVENTORY_DELETE_WRITE_KEYS : EXPENSE_DELETE_WRITE_KEYS;
          const reason = inventory ? 'inventory_delete' : 'expense_delete';
          if (this.deviceRecoveryBusy || this.storageRecoveryBlocked || this.cloudApplying || this.cloudRestorePending)
            throw new Error('正在進行其他儲存或還原，這筆紀錄未變更。');
          const before = keys.map(key => localStorage.getItem(key));
          this.deviceRecoveryBusy = true;
          let archive;
          try {
            archive = await this.prepareTemporaryWriteJournal(reason, keys, reason, inventory ? '庫存刪除前' : '支出刪除前');
            if (archive.previous.some(([, value], index) => value !== before[index])) throw new Error('本機資料剛有變動，請重新核對。');
            validate?.();
            this.commitDeviceReplacement([[keys[0], JSON.stringify(nextRows)],
              [ROW_DELETE_QUEUE_KEY, nextQueue.length ? JSON.stringify(nextQueue) : null]], archive);
            this[table] = nextRows;
            this.rowDeletionQueue = nextQueue;
          } finally {
            if (archive) this.releaseTemporaryWriteJournal(archive.id);
            this.deviceRecoveryBusy = false;
          }
        },
        requestQueuedRowDeletion(table, id) {
          const inventory = table === 'inventory';
          const label = inventory ? '庫存品項' : '支出';
          const target = this[table].find(row => row.id === id);
          if (!target || (!inventory && !this.assertDateUnlocked(target.date))) return;
          const expected = JSON.stringify(target);
          const syncNote = this.manualCloudMode ? '先從這台移除，按「上傳」才會同步刪除。' : '如果雲端暫時忙碌，會在稍後自動同步。';
          this.showConfirm(`確定要刪除這筆${label}嗎？${syncNote}`, async () => {
            const validate = () => {
              if (JSON.stringify(this[table].find(row => row.id === id)) !== expected || (!inventory && this.isDateLocked(target.date)))
                throw new Error(`這筆${label}剛被修改${inventory ? '' : '或鎖帳'}，未刪除。`);
            };
            validate();
            const owner = this.rowDeletionOwner();
            const linked = Boolean(this.cloudLastSync || this.cloudReady || this.cloudReceiveReview);
            if (linked && !owner) throw new Error('無法確認這台裝置的雲端帳號，這筆未刪除。請用原帳號登入後再試。');
            const queue = this.readRowDeletionQueue();
            if (linked) {
              const version = Number(target.version) || this.cloudBaseline[table]?.[id]?.version;
              if (!queue.some(row => row.id === id && row.owner === owner && (row.table || 'expenses') === table))
                queue.push({ id, owner, table, ...(inventory ? { minStock: this.inventorySafetyStock(target) } : { date: target.date }),
                  version: Number.isSafeInteger(version) && version >= 1 ? version : null, state: 'pending' });
            }
            const next = this[table].filter(row => row.id !== id);
            if (linked) await this.commitRowDeletionChange(table, next, queue, () => {
              validate();
              if (this.rowDeletionOwner() !== owner) throw new Error('登入帳號剛有變更，這筆未刪除。');
            });
            else {
              this.writeLocalStorageAtomically([[inventory ? 'momo_inventory' : 'momo_expenses', JSON.stringify(next)]]);
              this[table] = next;
            }
            if (inventory) {
              this.clearInventoryDraft(id);
              if (this.expandedInventoryId === id) this.expandedInventoryId = null;
            } else {
              this.clearExpenseDraft(id);
              if (this.expandedExpenseId === id) this.expandedExpenseId = null;
            }
            try { this.recordOperation(inventory ? 'inventory_delete' : 'expense_delete', `刪除${label}`,
              inventory ? target.name : `${target.date} ${target.category} · NT$ ${this.formatNumber(target.amount)}`,
              inventory ? { itemId: id } : { expenseId: id }); }
            catch (_) { /* Optional audit notes never undo a confirmed local transaction. */ }
            this.scheduleRowDeletionSync();
            this.showToast(linked ? `${label}已從這台移除，${this.manualCloudMode ? '等待上傳' : '雲端會自動同步'}` : `${label}已刪除`);
          }, { title: inventory ? '刪除庫存品項' : '刪除支出紀錄', subtitle: inventory ? target.name : `${target.date} ${target.category || ''}`.trim(),
            tone: 'danger', confirmLabel: inventory ? '刪除品項' : '刪除支出' });
        },
        deleteExpense(id) {
          this.requestQueuedRowDeletion('expenses', id);
        },
        scheduleRowDeletionSync(delay = 300) {
          if (this.manualCloudMode) return;
          if (this.rowDeletionTimer || this.rowDeletionSyncing || !this.online || !this.authUser || this.storageRecoveryBlocked || this.cloudRestorePending) return;
          if (!(Array.isArray(this.rowDeletionQueue) && this.rowDeletionQueue.some(row => row.owner === this.authUser.id && row.state === 'pending'))) return;
          this.rowDeletionTimer = setTimeout(() => {
            this.rowDeletionTimer = null;
            this.flushRowDeletionQueue();
          }, delay);
        },
        async expenseDeleteDateLocked(owner, date) {
          if (this.isDateLocked(date)) return true;
          const rows = await this.cloudRequest('closeouts', { query: `select=closeout_date&owner_id=eq.${encodeURIComponent(owner)}&closeout_date=eq.${encodeURIComponent(date)}` });
          if (!Array.isArray(rows)) throw new Error('無法確認雲端鎖帳狀態');
          return rows.length > 0;
        },
        updateRowDeletionQueue(expected, replacement) {
          const queue = this.readRowDeletionQueue();
          const index = queue.findIndex(row => row.id === expected.id && row.owner === expected.owner &&
            (row.table || 'expenses') === (expected.table || 'expenses'));
          if (index < 0 || JSON.stringify(queue[index]) !== JSON.stringify(expected)) return false;
          if (replacement) queue[index] = replacement;
          else queue.splice(index, 1);
          this.writeLocalStorageAtomically([[ROW_DELETE_QUEUE_KEY, queue.length ? JSON.stringify(queue) : null]]);
          this.rowDeletionQueue = queue;
          return true;
        },
        async flushRowDeletionQueue() {
          const owner = this.authUser?.id;
          if (!owner || !this.authSession?.access_token || !this.online || this.rowDeletionSyncing || this.storageRecoveryBlocked || this.cloudRestorePending) return;
          const busy = () => this.cloudVersionChecking || this.deviceRecoveryBusy || this.cloudSyncInFlight || this.cloudApplying || this.syncing || this.cloudStatus === 'loading' || this.cloudStatus === 'syncing';
          if (busy()) { this.scheduleRowDeletionSync(1500); return; }
          this.rowDeletionSyncing = true;
          this.rowDeletionError = '';
          let delay = 300;
          let completed = false;
          const current = row => this.authUser?.id === owner && this.online && !this.storageRecoveryBlocked && !this.cloudRestorePending && !busy()
            && !localStorage.getItem('momo_restore_in_progress') && !localStorage.getItem('momo_cloud_restore_pending')
            && this.readRowDeletionQueue().some(item => JSON.stringify(item) === JSON.stringify(row));
          try {
            this.rowDeletionQueue = this.readRowDeletionQueue();
            for (const row of this.rowDeletionQueue.filter(row => row.owner === owner && row.state === 'pending')) {
              if (this.manualCloudMode && !this.manualUpload?.deletes.has(JSON.stringify(row))) continue;
              const table = row.table || 'expenses';
              const expense = table === 'expenses';
              if (!current(row)) break;
              const cloud = await this.fetchCurrentCloudRow(table, { id: row.id });
              if (!current(row)) break;
              if (cloud) {
                if (cloud.owner_id !== owner || cloud.id !== row.id) throw new Error('雲端紀錄核對不完整，未刪除');
                const locked = expense && await this.expenseDeleteDateLocked(owner, cloud.expense_date);
                if (!current(row)) break;
                if (locked || (expense && row.date !== cloud.expense_date) || row.version === null || row.version !== Number(cloud.version)) {
                  this.updateRowDeletionQueue(row, { ...row, state: 'review' });
                  continue;
                }
                const deleted = await this.cloudRequest(table, { method: 'DELETE',
                  query: `owner_id=eq.${encodeURIComponent(owner)}&id=eq.${encodeURIComponent(row.id)}&version=eq.${row.version}` +
                    (expense ? `&expense_date=eq.${encodeURIComponent(row.date)}` : ''),
                  prefer: 'return=representation' });
                if (!current(row)) break;
                if (!Array.isArray(deleted) || !deleted.some(item => item.id === row.id && item.owner_id === owner)) {
                  const latest = await this.fetchCurrentCloudRow(table, { id: row.id });
                  if (!current(row)) break;
                  if (latest) {
                    if (Number(latest.version) === row.version) throw new Error('雲端尚未確認刪除，會再重試');
                    this.updateRowDeletionQueue(row, { ...row, state: 'review' });
                    continue;
                  }
                }
              }
              if (this.updateRowDeletionQueue(row, null)) {
                const receiptKey = `${owner}|${table}`;
                const receipts = this.rowDeletionReceipts.get(receiptKey) || new Set();
                receipts.add(row.id);
                if (receipts.size > 128) receipts.delete(receipts.values().next().value);
                this.rowDeletionReceipts.set(receiptKey, receipts);
                if (this.cloudBaseline[table]) delete this.cloudBaseline[table][row.id];
                completed = true;
                if (this.manualUpload) this.manualUpload.count++;
              }
            }
          } catch (error) {
            delay = 15000;
            this.rowDeletionError = this.manualCloudMode ? '雲端尚未確認刪除，請再按上傳。' : '雲端暫時未確認，刪除會自動重試。';
            this.recordCloudSyncFailure('同步刪除紀錄', error);
          } finally {
            this.rowDeletionSyncing = false;
            this.scheduleRowDeletionSync(delay);
            if (completed && !this.rowDeletionQueue.some(row => row.owner === owner)) this.queueCloudBackup();
          }
        },
        async reviewRowDeletion(table, id, keepCloud = false) {
          const owner = this.authUser?.id;
          const expense = table === 'expenses';
          const label = expense ? '支出' : '庫存品項';
          if (!owner || !this.online || this.cloudRestorePending || this.storageRecoveryBlocked || this.rowDeletionSyncing) return;
          try {
            const row = this.readRowDeletionQueue().find(row => row.id === id && row.owner === owner && (row.table || 'expenses') === table && row.state === 'review');
            if (!row) return;
            const cloud = await this.fetchCurrentCloudRow(table, { id });
            if (this.authUser?.id !== owner) return;
            if (!cloud) {
              if (this.updateRowDeletionQueue(row, { ...row, state: 'pending' })) this.scheduleRowDeletionSync();
              return;
            }
            if (cloud.id !== id || cloud.owner_id !== owner || !Number.isSafeInteger(Number(cloud.version)) || Number(cloud.version) < 1) throw new Error(`無法完整核對這筆${label}。`);
            if (expense && !keepCloud && await this.expenseDeleteDateLocked(owner, cloud.expense_date)) throw new Error('雲端這筆支出已鎖帳，不能刪除。可取消刪除並保留雲端版本。');
            const validate = () => {
              if (this.authUser?.id !== owner || !this.readRowDeletionQueue().some(item => JSON.stringify(item) === JSON.stringify(row)))
                throw new Error('登入或刪除狀態有變動，請重新核對。');
            };
            const summary = expense ? `${cloud.expense_date} · ${cloud.category} · NT$ ${this.formatNumber(cloud.amount)}`
              : `${cloud.name} · 雲端庫存 ${this.formatNumber(cloud.stock)} 件`;
            this.showConfirm(`${summary}。只處理這筆${label}。`, async () => {
              validate();
              if (keepCloud) {
                const latest = await this.fetchCurrentCloudRow(table, { id });
                if (!latest || latest.version !== cloud.version || latest.owner_id !== owner || latest.id !== id) throw new Error('雲端剛有變動，請重新核對。');
                validate();
                if (this[table].some(item => item.id === id)) throw new Error(`本機已有同一筆${label}，請重新核對。`);
                const local = expense ? this.cloudExpenseLocalRow(latest) : this.cloudInventoryLocalRow(latest, row.minStock);
                await this.commitRowDeletionChange(table, [...this[table], local],
                  this.readRowDeletionQueue().filter(item => !(item.id === id && item.owner === owner && (item.table || 'expenses') === table)), validate);
                const payload = this.buildCloudPayloads()[table].find(item => item.id === id);
                if (payload) this.setCloudBaselineRow(table, latest, payload);
                this.showToast(`已取消刪除，保留雲端這筆${label}`);
              } else if (this.updateRowDeletionQueue(row, { ...row, ...(expense ? { date: cloud.expense_date } : {}), version: Number(cloud.version), state: 'pending' })) {
                this.scheduleRowDeletionSync();
              }
            }, { title: keepCloud ? `取消刪除${label}` : `核對雲端${label}`, tone: keepCloud ? 'warning' : 'danger',
              confirmLabel: keepCloud ? '保留雲端這筆' : '確認刪除這一筆' });
          } catch (error) { this.showToast(error.message || `這筆${label}無法核對，資料仍保留。`, 'error', 8000); }
        },
        toggleExpenseDate(date) {
          this.collapsedExpenseDates = {
            ...this.collapsedExpenseDates,
            [date]: !this.collapsedExpenseDates[date]
          };
        },
        toggleExpenseEditor(id) {
          if (this.expandedExpenseId === id) {
            if(!this.expenseDraftHasChanges(this.expenses.find(e=>e.id===id))) this.clearExpenseDraft(id);
            this.expandedExpenseId = null;
            return;
          }
          const expense = this.expenses.find(item => item.id === id);
          if (expense) this.beginExpenseDraft(expense);
          this.expandedExpenseId = id;
        },

        // --- Tab 4: Inventory CRUD ---
        async addInventoryItem() {
          if (this.formActionBusy.inventory) return;
          this.formActionBusy.inventory = true;
          await this.$nextTick();
          try {
          const id = 'inv_' + Math.random().toString(36).substr(2, 9);
          this.inventory.push({
            id,
            name: this.newInventory.name.trim(),
            stock: Number(this.newInventory.stock) || 0,
            minStock: Math.max(1, Math.round(Number(this.newInventory.minStock) || 3)),
            notes: this.newInventory.notes.trim()
          });

          this.saveInventory();
          this.recordOperation('inventory_create', '新增庫存', this.inventory.at(-1)?.name || '', { itemId: id });
          this.flashRow(id);
          this.showToast('商品已建檔');

          this.newInventory.name = '';
          this.newInventory.stock = null;
          this.newInventory.minStock = 3;
          this.newInventory.notes = '';
          this.showInventoryForm = false;
          } finally {
            this.formActionBusy.inventory = false;
          }
        },
        async adjustStock(item, diff) {
          if (this.inventoryEditDrafts[item.id] && this.inventoryDraftHasChanges(item)) {
            this.showToast('此商品有未儲存的修正，請先儲存或取消', 'info');
            return;
          }
          this.clearInventoryDraft(item?.id);
          const previousStock = Number(item.stock) || 0;
          item.stock = Math.max(0, previousStock + diff);
          try { this.writeLocalStorageAtomically([['momo_inventory', JSON.stringify(this.inventory)]]); }
          catch (error) {
            item.stock = previousStock;
            this.showToast(`庫存未變更：${error.message}`, 'error', 7000);
            return;
          }
          if (this.manualCloudMode || !this.cloudReady || !this.authUser) {
            this.saveInventory();
            if (Number(item.stock) === previousStock) return;
            clearTimeout(this._undoTimer);
            this.stockUndo={id:item.id,item,name:item.name,before:previousStock,after:item.stock};
            this._undoTimer=setTimeout(()=>{this.stockUndo=null},6500);
              this.recordOperation('inventory_update', '調整庫存', item.name, { itemId: item.id });
            return;
          }
          try {
            const result = await this.cloudRequest('rpc/adjust_inventory_stock', {
              method: 'POST',
              body: { p_item_id: item.id, p_delta: diff }
            });
            const row = Array.isArray(result) ? result[0] : result;
            if (!row?.id) throw new Error('庫存更新未回傳資料');
            item.stock = Number(row.stock) || 0;
            item.version = Number(row.version) || item.version || 1;
            this.setCloudBaselineRow('inventory', row);
            localStorage.setItem('momo_inventory', JSON.stringify(this.inventory));
            this.queueCloudBackup();
          } catch (error) {
            item.stock = previousStock;
            localStorage.setItem('momo_inventory', JSON.stringify(this.inventory));
            this.showToast(`庫存更新失敗：${error.message}`, 'error', 7000);
          }
        },
        setInventoryStock(item, targetStock) {
          if (!item?.id) return;
          const target = Math.max(0, Math.round(Number(targetStock) || 0));
          const current = Math.max(0, Math.round(Number(item.stock) || 0));
          const diff = target - current;
          if (diff === 0) {
            this.showToast('庫存數量未變更', 'info');
            return;
          }
          return this.adjustStock(item, diff);
        },
        refillInventoryToSafety(item) {
          const target = this.inventorySafetyStock(item);
          if (!item?.id || Number(item.stock) >= target) return;
          return this.setInventoryStock(item, target);
        },
        async undoStock(){
          const u=this.stockUndo;
          this.stockUndo=null;
          const item=this.inventory.find(i=>i.id===u?.id);
          if(!item || item!==u.item || item.stock!==u.after) return this.showToast('庫存已變動，請核對','info');
          await this.setInventoryStock(item,u.before);
          this.stockUndo=null;
        },
        toggleInventoryEditor(id) {
          if (this.expandedInventoryId === id) {
            if(!this.inventoryDraftHasChanges(this.inventory.find(i=>i.id===id))) this.clearInventoryDraft(id);
            this.expandedInventoryId = null;
            return;
          }
          const item = this.inventory.find(entry => entry.id === id);
          if (item) this.beginInventoryDraft(item);
          this.expandedInventoryId = id;
        },
        getInventoryStatus(item) {
          const stock = Number(item.stock) || 0;
          if (stock === 0) return { key: 'out', label: '缺貨' };
          if (this.isInventoryLow(item)) return { key: 'low', label: '低庫存' };
          return { key: 'ok', label: '庫存正常' };
        },
        deleteInventoryItem(id) {
          this.requestQueuedRowDeletion('inventory', id);
        },

        // --- Tab 5: CRM Notes Saving ---
        saveNotes() {
          // Debounced save to prevent lag while typing
          if (this.crmNotesTimer) {
            clearTimeout(this.crmNotesTimer);
          }
          this.crmNotesTimer = setTimeout(() => {
            try {
              this.writeLocalStorageAtomically([['momo_crmNotes', JSON.stringify(this.crmNotes)]]);
              this.queueCloudSync();
            } catch (error) {
              this.showToast(`CRM 備註儲存失敗：${error.message || error}`, 'error', 8000);
            } finally {
              this.crmNotesTimer = null;
            }
          }, 1000); // 1-second debounce
        },

        crmCustomerStatusTone(customer = {}) {
          const group = String(customer.returnGroup || '');
          if (Number(customer.prepaidBalance) < 0 || group === 'dormant') return 'is-danger';
          if (customer.prepaidLow || ['inactive', 'overdue'].includes(group)) return 'is-warn';
          if (['upcoming', 'prepaidDormant'].includes(group)) return 'is-info';
          if (group === 'stable') return 'is-ok';
          return 'is-neutral';
        },
        statusToneClasses(tone, type = 'pill') {
          const toneMap = {
            ok: 'ok',
            good: 'ok',
            info: 'info',
            warn: 'warn',
            warning: 'warn',
            error: 'danger',
            risk: 'danger',
            danger: 'danger',
            neutral: 'neutral'
          };
          const status = toneMap[tone] || 'neutral';
          return `${type === 'dot' ? 'momo-status-dot' : 'momo-status-badge'} momo-status-tone is-${status}`;
        },
        measureLocalStorage() {
          const size = { totalBytes: 0, businessBytes: 0, legacyBytes: 0 };
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const key = localStorage.key(i);
              if (!key) continue;
              const bytes = new Blob([key, localStorage.getItem(key) || '']).size;
              size.totalBytes += bytes;
              if (PRIMARY_LOCAL_KEYS.has(key)) size.businessBytes += bytes;
              else if (key === LEGACY_LOCAL_SNAPSHOTS_KEY || key.startsWith(LEGACY_PRE_CLOUD_PREFIX)
                || key.startsWith(CLOUD_REVIEW_PREFIX)) size.legacyBytes += bytes;
            }
          } catch (_) { /* This is a local estimate, not a browser quota test. */ }
          return size;
        },
        buildDataSafetyReport() {
          const issues = [];
          const addIssue = (severity, code, message) => issues.push({ severity, code, message });
          const localDataCount = this.localDataCount;
          const storageBreakdown = this.measureLocalStorage();
          const storageBytes = storageBreakdown.totalBytes;
          const integrity = this.runIntegrityCheck(false);

          if (!this.hasMeaningfulLocalData()) {
            addIssue('warning', 'no_local_data', '目前沒有可用的本機業務資料；若不是新裝置，請先重新載入雲端或匯入備份。');
          }
          if (this.storageRecoveryBlocked) addIssue('error', 'storage_recovery_blocked', this.storageRecoveryBlocked.reason === 'startup_write_failed'
            ? '這台裝置無法完成啟動寫入，目前保留原帳、暫停同步。請先下載 JSON，稍後關閉重開，不要清除瀏覽器資料。'
            : '偵測到未完成的本機寫入回復；雲端與 Calendar 已暫停，請使用還原前保護快照。');
          if (integrity.status === 'error') addIssue('error', 'integrity_error', `完整性檢查有 ${integrity.errorCount} 個錯誤。`);
          if (integrity.status === 'warning') addIssue('warning', 'integrity_warning', `完整性檢查有 ${integrity.warningCount} 個提醒。`);
          if (this.backupStatus === 'error') addIssue('error', 'backup_error', '最近一次雲端備份失敗，請重新建立備份。');
          else if (this.backupReminder.due) addIssue('warning', 'backup_due', this.backupReminder.message);
          (this.cloudBackupHealth.issues || []).forEach(issue => addIssue(issue.severity, issue.code || issue.type, issue.message));
          if (this.cloudStatus === 'conflict' || this.cloudConflict) addIssue('error', 'cloud_conflict', '雲端有版本衝突，請先選擇保留雲端或保留本機。');
          if (this.cloudStatus === 'error') addIssue('error', 'cloud_error', this.cloudMessage || '雲端同步狀態異常。');
          if (this.cloudRestorePending) addIssue('warning', 'cloud_restore_pending', '本機還原版本正在受保護，雲端同步已暫停；請先下載 JSON 或明確載回雲端。');
          if (this.cloudMigrationNeeded) addIssue('warning', 'cloud_migration', '本機資料尚未完成首次搬移到 Supabase。');
          if (!this.manualCloudMode && !this.cloudSyncInFlight && !this.cloudSyncTimer && !this.cloudSyncPending && !this.cloudApplying
              && !this.storageRecoveryBlocked && !this.cloudConflict && !this.cloudMigrationNeeded && !this.cloudRestorePending
              && !['syncing', 'loading', 'error', 'conflict'].includes(this.cloudStatus)
              && (this.cloudPendingWrite || (this.cloudReady && this.hasLocalVersionedChanges()))) {
            addIssue('warning', 'cloud_upload_waiting', '本機有尚未送出的修改。請確認網路與登入狀態，暫時不要清除瀏覽器資料。');
          }
          if (this.updateAvailable) addIssue('warning', 'pwa_update_available', '已有新版可套用，建議更新後再繼續使用。');
          if (storageBytes > 4 * 1024 * 1024) addIssue('warning', 'storage_large', '帳目儲存空間可能接近瀏覽器上限；請先下載 JSON 備份，不用刪舊帳或清除網站資料。');

          const errorCount = issues.filter(issue => issue.severity === 'error').length;
          const warningCount = issues.filter(issue => issue.severity === 'warning').length;
          return {
            status: errorCount ? 'error' : warningCount ? 'warning' : 'ok',
            errorCount,
            warningCount,
            checkedAt: new Date().toISOString(),
            localDataCount,
            storageBytes,
            storageBreakdown,
            issues: issues.slice(0, 20)
          };
        },
        runDataSafetyCheck(showResult = true) {
          this.safetyChecking = true;
          try {
            const report = this.buildDataSafetyReport();
            this.safetyReport = report;
            try { localStorage.setItem('momo_safety_report', JSON.stringify(report)); } catch (_) {}
            if (showResult) {
              const firstIssue = report.issues?.[0]?.message;
              this.showToast(
                report.status === 'ok'
                  ? '資料安全檢查通過'
                  : `資料安全檢查：${report.errorCount} 錯誤、${report.warningCount} 提醒${firstIssue ? `｜${firstIssue}` : ''}`,
                report.status === 'ok' ? 'success' : 'error',
                9000
              );
            }
            return report;
          } finally {
            this.safetyChecking = false;
          }
        },
        async runSystemStatusCheck(showResult = true) {
          if (this.safetyChecking || this.pwaCheckingUpdate) return this.safetyReport;
          this.safetyChecking = true;
          try {
            await this.checkPwaUpdate(false);
          if ((showResult || this.safetyMaintenanceSection === 'maintenance') && this.cloudReady && this.authUser
            && this.cloudBackupStatus !== 'loading' && this.cloudBackupStatus !== 'restoring') {
              await this.fetchCloudBackupList({ silent: true, refreshSafety: false });
            }
            const report = this.buildDataSafetyReport();
            this.safetyReport = report;
            try { localStorage.setItem('momo_safety_report', JSON.stringify(report)); } catch (_) {}
            if (showResult) {
              const firstIssue = report.issues?.[0]?.message;
              this.showToast(
                report.status === 'ok'
                  ? '系統狀態檢查完成：目前正常'
                  : `系統狀態檢查：${report.errorCount} 錯誤、${report.warningCount} 提醒${firstIssue ? `｜${firstIssue}` : ''}`,
                report.status === 'ok' ? 'success' : 'error',
                9000
              );
            }
            return report;
          } finally {
            this.safetyChecking = false;
          }
        },
        buildBackupData() {
          return MomoCore.cloneJsonValue({
            schemaVersion: this.dataSchemaVersion,
            createdAt: new Date().toISOString(),
            momo_orders: this.orders,
            momo_expenses: this.expenses,
            momo_inventory: this.inventory,
            momo_customers: this.customers,
            momo_prepaidLedger: this.prepaidLedger,
            momo_crmNotes: this.crmNotes,
            momo_crmFormulas: this.crmFormulas,
            momo_closeoutRecords: this.closeoutRecords,
            momo_servicesConfig: this.servicesConfig,
            ...(this.fixedReady && this.fixedOwner ? {momo_fixedSettings:{owner_id:this.fixedOwner,revision:this.fixedRevision,rules:MomoCore.cloneJsonValue(this.fixedRules)}}:{}),
            momo_servicesConfigUpdatedAt: localStorage.getItem('momo_servicesConfigUpdatedAt') || null,
            momo_operationLogs: this.operationLogs
          });
        },
        replaceBusinessStateFromBackup(payload = {}, servicesIncluded = true) {
          this.orders = MomoCore.cloneJsonValue(payload.momo_orders || []);
          this.expenses = MomoCore.cloneJsonValue(payload.momo_expenses || []).map(expense => ({
            ...expense,
            paymentMethod: MomoCore.normalizeExpensePaymentMethod(expense?.paymentMethod)
          }));
          this.inventory = MomoCore.cloneJsonValue(payload.momo_inventory || []);
          this.customers = MomoCore.cloneJsonValue(payload.momo_customers || []);
          this.prepaidLedger = MomoCore.cloneJsonValue(payload.momo_prepaidLedger || []);
          this.crmNotes = MomoCore.cloneJsonValue(payload.momo_crmNotes || {});
          this.crmFormulas = MomoCore.cloneJsonValue(payload.momo_crmFormulas || {});
          const restoredCloseouts = MomoCore.cloneJsonValue(payload.momo_closeoutRecords || {});
          this.closeoutRecords = Object.fromEntries(Object.entries(restoredCloseouts).map(([date, record]) => {
            const cash = Math.round(Number(record?.cash) || 0);
            const cashPrepaidIn = Math.round(Number(record?.cashPrepaidIn) || 0);
            return [date, {
              ...record,
              openingCash: Math.max(0, Math.round(Number(record?.openingCash) || 0)),
              cashExpenses: Math.max(0, Math.round(Number(record?.cashExpenses) || 0)),
              actualCashIn: record?.actualCashIn === undefined || record?.actualCashIn === null
                ? cash + cashPrepaidIn
                : Math.round(Number(record.actualCashIn) || 0)
            }];
          }));
          this.operationLogs = MomoCore.cloneJsonValue(payload.momo_operationLogs || []);
          if (servicesIncluded) this.servicesConfig = MomoCore.cloneJsonValue(payload.momo_servicesConfig || []);
          this.migrateLegacyCalendarActualDurations(payload.schemaVersion || 1);
          this.migrateCustomerIdentity();
          this.reconcilePrepaidLedger();
        },
        shouldPauseCloudAfterRestore() {
          return Boolean(this.cloudReady || this.cloudLastSync || localStorage.getItem('momo_cloud_last_sync'));
        },
        markCloudRestorePending(source = 'backup_restore', persisted = null) {
          if (!persisted && !this.shouldPauseCloudAfterRestore()) return false;
          const pending = persisted || {
            at: new Date().toISOString(),
            source,
            ownerId: this.authUser?.id || null
          };
          if (!persisted) localStorage.setItem('momo_cloud_restore_pending', JSON.stringify(pending));
          this.cloudRestorePending = pending;
          this.cloudReceiveReview = null;
          this.cloudConflict = null;
          this.cloudReady = false;
          this.cloudMigrationNeeded = false;
          this.cloudSyncPending = false;
          if (this.cloudSyncTimer) clearTimeout(this.cloudSyncTimer);
          this.cloudSyncTimer = null;
          if (this.cloudVersionPollTimer) clearInterval(this.cloudVersionPollTimer);
          this.cloudVersionPollTimer = null;
          this.cloudStatus = 'restore_pending';
          this.cloudMessage = '本機還原版本已保護，雲端同步暫停；可先下載 JSON，或重新載入雲端放棄本機還原。';
          return true;
        },
        clearCloudRestorePending() {
          localStorage.removeItem('momo_cloud_restore_pending');
          this.cloudRestorePending = null;
        },
        validateDeviceBackup(data) {
          const validation = MomoCore.validateAndNormalizeBackupPayload(data, {
            currentSchemaVersion: this.dataSchemaVersion
          });
          if (!validation.ok) throw new Error(validation.errors.slice(0, 4).join('；'));
          return validation;
        },
        async restoreBackupOnThisDevice(data, source) {
          let validation;
          const check = () => {
            if (this.cloudSyncInFlight || this.cloudStatus === 'loading' || this.syncing)
              throw new Error('目前正在同步，請等同步結束再還原');
          };
          const servicesIncluded = await this.withDeviceRecovery(source, () => {
            check();
            validation = this.validateDeviceBackup(data);
          }, archive => {
            check();
            return this.applyBackupData(data, { source, archive, validation });
          });
          this.fixedImport=validation.data.momo_fixedSettings || null;
          this.runDataSafetyCheck(false);
          return servicesIncluded;
        },
        applyBackupData(data, options = {}) {
          if (!options.archive) throw new Error('尚未建立還原前的保護副本，未改動原資料。');
          const validation = options.validation || MomoCore.validateAndNormalizeBackupPayload(data, {
            currentSchemaVersion: this.dataSchemaVersion
          });
          if (!validation.ok) throw new Error(validation.errors.join('；'));

          const rollback = this.buildBackupData();
          try {
            this.replaceBusinessStateFromBackup(validation.data, validation.servicesIncluded);
            const integrity = this.runIntegrityCheck(false);
            if (integrity.errorCount > 0) {
              throw new Error(`備份完整性檢查未通過（${integrity.errorCount} 個錯誤）`);
            }
            const servicesUpdatedAt = validation.servicesIncluded
              ? (validation.data.momo_servicesConfigUpdatedAt || validation.data.createdAt || new Date().toISOString())
              : localStorage.getItem('momo_servicesConfigUpdatedAt');
            const pending = { at: new Date().toISOString(), source: options.source, ownerId: options.archive.owner };
            this.commitDeviceReplacement([...this.buildBusinessStorageEntries(servicesUpdatedAt),
              ['momo_cloud_restore_pending', JSON.stringify(pending)]
            ], options.archive);
            this.markCloudRestorePending(options.source, pending);
            return validation.servicesIncluded;
          } catch (error) {
            try {
              this.replaceBusinessStateFromBackup(rollback, true);
            } catch (rollbackError) {
              console.error('Backup rollback failed:', rollbackError);
              throw new Error(`${error.message || error}；回復原資料也失敗：${rollbackError.message || rollbackError}`);
            }
            throw error;
          }
        },
        runIntegrityCheck(showResult = true) {
          const issues = [];
          const addIssue = (severity, code, message, extra = {}) => {
            if (issues.length < 100) issues.push({ severity, code, message, ...extra });
          };
          const validDate = MomoCore.isValidISODate;
          const checkDuplicateIds = (label, rows) => {
            const seen = new Set();
            (rows || []).forEach(row => {
              if (!row?.id) addIssue('error', `${label}_missing_id`, `${label}有缺少 ID 的資料`);
              else if (seen.has(row.id)) addIssue('error', `${label}_duplicate_id`, `${label}出現重複 ID：${row.id}`);
              else seen.add(row.id);
            });
          };

          checkDuplicateIds('顧客', this.customers);
          checkDuplicateIds('業績', this.orders);
          checkDuplicateIds('支出', this.expenses);
          checkDuplicateIds('庫存', this.inventory);
          checkDuplicateIds('儲值帳本', this.prepaidLedger);

          const customerIds = new Set(this.customers.map(customer => customer.id).filter(Boolean));
          const sourceEvents = new Set();
          const externalOrderIds = new Set();
          const reversedEntryIds = new Set();
          this.customers.forEach(customer => {
            if (!String(customer.name || '').trim()) addIssue('error', 'customer_missing_name', `顧客 ${customer.id || '未知'} 缺少姓名`, { tab: 'crm', customerId: customer.id });
            if (customer.mergedIntoCustomerId && !customerIds.has(customer.mergedIntoCustomerId)) addIssue('error', 'customer_merge_target_missing', `封存顧客 ${customer.id || '未知'} 的合併目標不存在`, { tab: 'crm', customerId: customer.id });
            if (customer.mergedIntoCustomerId && !customer.archivedAt) addIssue('warning', 'customer_merge_not_archived', `顧客 ${customer.id || '未知'} 已合併但尚未標記封存`, { tab: 'crm', customerId: customer.id });
          });
          this.orders.forEach(order => {
            const target = { tab: 'orders', orderId: order.id, customerId: order.customerId };
            if (!customerIds.has(order.customerId) && !(!order.customerId && MomoCore.isDirectPayment(order.paymentMethod) && order.customerName?.trim())) addIssue('error', 'order_orphan_customer', `業績 ${order.id || '未知'} 找不到對應顧客`, target);
            if (!validDate(order.date)) addIssue('error', 'order_invalid_date', `業績 ${order.id || '未知'} 日期格式錯誤`, target);
            if (!MomoCore.isFiniteNumericInput(order.amount)
              || (!this.isCorrectionSlip(order) && Number(order.amount) < 0)
              || (this.isCorrectionSlip(order) && Number(order.amount) === 0)) {
              addIssue('error', 'order_invalid_amount', `業績 ${order.id || '未知'} 金額錯誤`, target);
            }
            if (!['現金', '轉帳', '儲值扣款', '現金＋儲值扣款', '儲值進帳'].includes(order.paymentMethod)) addIssue('error', 'order_invalid_payment', `業績 ${order.id || '未知'} 付款方式錯誤`, target);
            if (order.paymentMethod === '儲值進帳' && !['現金', '轉帳'].includes(order.topupChannel)) addIssue('error', 'order_invalid_topup_channel', `業績 ${order.id || '未知'} 儲值收款方式錯誤`, target);
            if (!this.isCorrectionSlip(order) && order.paymentMethod === '現金＋儲值扣款' && !(Number(order.cashAmount) > 0 && Number(order.cashAmount) < Number(order.amount))) {
              addIssue('error', 'order_invalid_mixed_payment', `業績 ${order.id || '未知'} 混合付款金額錯誤`, target);
            }
            if (order.sourceEventId) {
              if (sourceEvents.has(order.sourceEventId)) addIssue('error', 'duplicate_calendar_event', `Google 行事曆事件重複：${order.sourceEventId}`, target);
              sourceEvents.add(order.sourceEventId);
            }
            if (order.orderId && order.source === 'google_calendar' && this.isOrderActive(order)) {
              const accountingKey = String(order.orderId).trim().toLocaleLowerCase('zh-TW');
              if (externalOrderIds.has(accountingKey)) addIssue('error', 'duplicate_calendar_order_id', `Google 行事曆 Order ID 重複：${order.orderId}`, target);
              externalOrderIds.add(accountingKey);
            }
          });
          this.expenses.forEach(expense => {
            const target = { tab: 'expenses', expenseId: expense.id };
            if (!validDate(expense.date)) addIssue('error', 'expense_invalid_date', `支出 ${expense.id || '未知'} 日期格式錯誤`, target);
            if (!MomoCore.isFiniteNumericInput(expense.amount) || Number(expense.amount) < 0) addIssue('error', 'expense_invalid_amount', `支出 ${expense.id || '未知'} 金額錯誤`, target);
            if (!Object.values(MomoCore.EXPENSE_PAYMENT).includes(expense.paymentMethod)) addIssue('error', 'expense_invalid_payment', `支出 ${expense.id || '未知'} 付款來源錯誤`, target);
          });
          this.inventory.forEach(item => {
            if (!String(item.name || '').trim()) addIssue('error', 'inventory_missing_name', `庫存 ${item.id || '未知'} 缺少品名`);
            if (!MomoCore.isFiniteNumericInput(item.stock) || !Number.isInteger(Number(item.stock)) || Number(item.stock) < 0) addIssue('error', 'inventory_invalid_stock', `庫存「${item.name || item.id}」數量錯誤`);
          });
          this.prepaidLedger.forEach(entry => {
            const target = { tab: 'crm', customerId: entry.customerId };
            if (!customerIds.has(entry.customerId)) addIssue('error', 'ledger_orphan_customer', `儲值帳本 ${entry.id || '未知'} 找不到對應顧客`, target);
            if (!validDate(entry.date)) addIssue('error', 'ledger_invalid_date', `儲值帳本 ${entry.id || '未知'} 日期格式錯誤`, target);
            if (!MomoCore.isFiniteNumericInput(entry.signedAmount) || Number(entry.signedAmount) === 0) addIssue('error', 'ledger_invalid_amount', `儲值帳本 ${entry.id || '未知'} 金額錯誤`, target);
            if (entry.reversalOfEntryId) {
              if (reversedEntryIds.has(entry.reversalOfEntryId)) addIssue('error', 'ledger_duplicate_reversal', `儲值帳本分錄 ${entry.reversalOfEntryId} 被重複沖銷`, target);
              reversedEntryIds.add(entry.reversalOfEntryId);
            }
          });
          Object.keys(this.crmNotes || {}).forEach(customerId => {
            if (!customerIds.has(customerId)) addIssue('warning', 'orphan_crm_note', `CRM 備註找不到顧客：${customerId}`, { tab: 'crm', customerId });
          });
          Object.entries(this.prepaidTotalsByCustomer || {}).forEach(([customerId, totals]) => {
            if (Number(totals.balance) < 0) addIssue('warning', 'negative_prepaid_balance', `${this.customerMap[customerId]?.name || customerId} 儲值餘額為負數`, { tab: 'crm', customerId });
          });
          this.collectOperationalIssues().forEach(issue => {
            const exists = issues.some(existing => existing.code === issue.code && existing.message === issue.message);
            if (!exists) addIssue(issue.severity, issue.code, issue.message, issue);
          });

          const errorCount = issues.filter(issue => issue.severity === 'error').length;
          const warningCount = issues.filter(issue => issue.severity === 'warning').length;
          const report = {
            status: errorCount ? 'error' : warningCount ? 'warning' : 'ok',
            errorCount,
            warningCount,
            checkedAt: new Date().toISOString(),
            counts: {
              customers: this.customers.length,
              orders: this.orders.length,
              prepaidLedger: this.prepaidLedger.length,
              expenses: this.expenses.length,
              inventory: this.inventory.length
            },
            issues
          };
          this.integrityReport = report;
          try { localStorage.setItem('momo_integrity_report', JSON.stringify(report)); } catch (_) {}
          if (showResult) {
            const preview = issues.slice(0, 2).map(issue => issue.message).join('；');
            this.showToast(
              report.status === 'ok' ? '資料完整性檢查通過' : `完整性檢查：${errorCount} 錯誤、${warningCount} 提醒${preview ? `｜${preview}` : ''}`,
              report.status === 'ok' ? 'success' : 'error',
              9000
            );
          }
          return report;
        },
        backupDay(date = new Date()) {
          return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(date);
        },
        nextBackupDayAt(day) {
          return Date.parse(day + 'T00:00:00+08:00') + 86400000 + 2000;
        },
        setAutomaticCloudBackup(enabled) {
          try { localStorage.setItem(AUTO_BACKUP_SETTING, enabled ? 'on' : 'off'); }
          catch (_) {
            this.showToast('無法保存這台裝置的備份設定，設定未變更。', 'error');
            return;
          }
          this.automaticCloudBackup = enabled;
          const job = this.readCloudBackupWork();
          if (!enabled && job && job.kind !== 'manual' && !this.cloudBackupActive) {
            this.persistCloudBackupWork(job.owner, null, job.id);
            if (this.cloudBackupTimer) clearTimeout(this.cloudBackupTimer);
            this.cloudBackupTimer = null;
            this.backupWaitUntil = null;
            this.backupStatus = 'idle';
          }
        },
        async digestBackupBusiness(payload) {
          const stable = value => value && typeof value === 'object'
            ? Array.isArray(value) ? value.map(stable)
              : Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]))
            : value;
          const content = Object.create(null);
          for (const key of PRIMARY_LOCAL_KEYS) {
            if (key === 'momo_operation_logs') continue;
            const value = payload[key];
            if (Array.isArray(value)) {
              content[key] = value.map(row => {
                if (row && typeof row === 'object' && !Array.isArray(row)) {
                  const { updatedAt, lastSyncedAt, version, ...business } = row;
                  return JSON.stringify(stable(business));
                }
                return JSON.stringify(stable(row));
              }).sort();
            } else content[key] = stable(value);
          }
          const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(content)));
          return 'v1:' + Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
        },
        async readBackupMetadataForWork(owner, filters = {}) {
          const rows = await this.cloudRequest('data_backups', { query: new URLSearchParams({
            select: 'id,created_at,backup_date,integrity', owner_id: `eq.${owner}`,
            order: 'created_at.desc,id.desc', limit: '1', ...filters
          }).toString(), cache: 'no-store' });
          if (this.authUser?.id !== owner || !Array.isArray(rows))
            throw new Error('無法核對最近的雲端備份');
          return rows[0] || null;
        },
        readCloudBackupWork(owner = this.authUser?.id) {
          if (!owner) return null;
          if (this.cloudBackupWork?.owner === owner) return this.cloudBackupWork;
          try {
            const saved = safeParse(localStorage.getItem(`momo_cloud_backup_work_${owner}`), null);
            return saved?.owner === owner && typeof saved.id === 'string' && Number.isFinite(saved.dueAt)
              && Number.isInteger(saved.attempts) && saved.attempts >= 0 ? saved : null;
          } catch (_) { return null; }
        },
        persistCloudBackupWork(owner, work, completedId = null) {
          if (!owner || this.authUser?.id !== owner) return;
          this.cloudBackupWork = work;
          const key = `momo_cloud_backup_work_${owner}`;
          try {
            if (work) localStorage.setItem(key, JSON.stringify(work));
            else if (safeParse(localStorage.getItem(key), null)?.id === completedId) localStorage.removeItem(key);
          } catch (_) { /* Keep the retry in memory if only metadata cannot be saved. */ }
        },
        queueCloudBackup({ manual = false } = {}) {
          const owner = this.authUser?.id;
          if (!owner || !this.cloudReady || !this.authSession?.access_token) return false;
          if (!manual && (!this.automaticCloudBackup || !this.hasMeaningfulLocalData())) return false;
          const existing = this.readCloudBackupWork(owner);
          if (!existing || (manual && existing.kind !== 'manual')) {
            if (this.cloudBackupTimer) clearTimeout(this.cloudBackupTimer);
            this.cloudBackupTimer = null;
            this.backupWaitUntil = null;
            this.persistCloudBackupWork(owner, {
              owner, kind: manual ? 'manual' : 'auto', id: this.generateStableId('cloudbackup'), attempts: 0, dueAt: Date.now() + 2000
            });
          } else if (!manual && existing.attempts > 0 && !existing.followUp) {
            // A cloud upload can finish while the current backup request is still being confirmed.
            this.persistCloudBackupWork(owner, { ...existing, followUp: true });
          }
          this.scheduleCloudBackupWork();
          return true;
        },
        cloudBackupReady(owner) {
          return Boolean(owner && this.authUser?.id === owner && this.authSession?.access_token && this.cloudReady
            && this.online && !document.hidden && !this.syncing && !this.cloudSyncInFlight
            && !this.cloudPendingWrite && !this.cloudSyncTimer && !this.cloudSyncPending && !this.cloudApplying
            && !this.cloudConflict && !this.cloudReceiveReview && this.cloudStatus !== 'loading'
            && !this.storageRecoveryBlocked && !this.cloudRestorePending && !this.deviceRecoveryBusy
            && !this.rowDeletionSyncing && !this.visibleRowDeletionQueue.length
            && this.cloudBackupStatus !== 'restoring' && !localStorage.getItem('momo_cloud_pending_write'));
        },
        canStartCloudBackup(owner) {
          return !this.cloudBackupActive && this.cloudBackupReady(owner);
        },
        scheduleCloudBackupWork() {
          const owner = this.authUser?.id;
          const job = this.readCloudBackupWork(owner);
          if (!job) return;
          if (job.kind !== 'manual' && !this.automaticCloudBackup) return;
          if (job.waitUntil) this.backupWaitUntil = job.waitUntil;
          if (!this.cloudBackupActive)
            this.backupStatus = job.waitUntil > Date.now() ? 'deferred' : job.attempts >= 3 ? 'error' : job.attempts ? 'retrying' : 'queued';
          if (job.attempts >= CLOUD_BACKUP_RETRY_DELAYS.length) return;
          if (this.cloudBackupTimer || !this.canStartCloudBackup(owner)) return;
          this.cloudBackupTimer = setTimeout(() => {
            this.cloudBackupTimer = null;
            if (this.authUser?.id === owner) this.runQueuedCloudBackup();
          }, Math.max(0, job.dueAt - Date.now()));
        },
        async runQueuedCloudBackup({ now = false, silent = true } = {}) {
          const owner = this.authUser?.id;
          const job = this.readCloudBackupWork(owner);
          if (!job || (job.kind !== 'manual' && !this.automaticCloudBackup) || !this.canStartCloudBackup(owner)) return false;
          if ((!now || job.waitUntil) && job.dueAt > Date.now()) {
            this.scheduleCloudBackupWork();
            return false;
          }
          if (this.cloudBackupTimer) clearTimeout(this.cloudBackupTimer);
          this.cloudBackupTimer = null;
          const attempt = { ...job, waitUntil: null, attempts: job.attempts + 1 };
          this.persistCloudBackupWork(owner, attempt);
          let result;
          if (job.kind !== 'manual' && navigator.locks?.request) {
            try {
              result = await navigator.locks.request(`momohair-backup:${owner}`, () => this.createCloudBackupForWork(attempt, { silent }));
            } catch (_) { result = false; }
          } else result = await this.createCloudBackupForWork(attempt, { silent });
          if (this.authUser?.id !== owner) return false;
          const latest = this.readCloudBackupWork(owner);
          if (latest?.id === attempt.id) {
            if (result?.deferUntil) this.persistCloudBackupWork(owner, { ...latest, followUp: false, attempts: 0, dueAt: result.deferUntil, waitUntil: result.deferUntil });
            else if (result === true || (attempt.kind !== 'manual' && !this.automaticCloudBackup)) {
              this.persistCloudBackupWork(owner, null, attempt.id);
              this.backupWaitUntil = null;
              if (result === true && latest.followUp) this.queueCloudBackup();
            }
            else {
              const delay = CLOUD_BACKUP_RETRY_DELAYS[Math.min(attempt.attempts - 1, CLOUD_BACKUP_RETRY_DELAYS.length - 1)];
              this.persistCloudBackupWork(owner, { ...latest, dueAt: Date.now() + delay });
            }
          }
          this.scheduleCloudBackupWork();
          return result === true;
        },
        runStartupCloudBackup() {
          if (!this.cloudReady || !this.authUser || !this.authSession?.access_token) return;
          if (this.readCloudBackupWork()) this.scheduleCloudBackupWork();
        },
        async createCloudBackupForWork(job, { silent = true } = {}) {
          const owner = job.owner;
          const automatic = job.kind !== 'manual';
          if (!this.canStartCloudBackup(owner) || (automatic && !this.automaticCloudBackup)) return false;
          this.cloudBackupActive = true;
          this.backupStatus = 'saving';
          try {
            let confirmed = null;
            if (job.attempts > 1) {
              // The previous request may have committed before its response was lost.
              confirmed = await this.readBackupMetadataForWork(owner, { 'integrity->>backup_request_id': `eq.${job.id}` });
            }
            if (!confirmed) {
              if (!this.cloudBackupReady(owner) || (automatic && !this.automaticCloudBackup)) return false;
              const day = this.backupDay();
              const payload = this.buildBackupData();
              let digest = null;
              try { digest = await this.digestBackupBusiness(payload); }
              catch (error) { if (automatic) throw error; }
              if (automatic) {
                const previous = await this.readBackupMetadataForWork(owner, { 'integrity->>business_digest': 'not.is.null' });
                if (previous?.integrity?.business_digest === digest) {
                  this.backupStatus = 'ready';
                  this.lastCloudBackupAt = previous.created_at || this.lastCloudBackupAt;
                  return true;
                }
                const existing = await this.readBackupMetadataForWork(owner, {
                  backup_date: `eq.${day}`, 'integrity->>backup_kind': `eq.${AUTOMATIC_BACKUP_KIND}`
                });
                if (existing) return { deferUntil: this.nextBackupDayAt(day) };
                if (day !== this.backupDay()) return { deferUntil: Date.now() + 2000 };
              }
              if (!this.cloudBackupReady(owner) || (automatic && !this.automaticCloudBackup)) return false;
              const integrity = { ...this.runIntegrityCheck(false), backup_request_id: job.id,
                backup_kind: automatic ? AUTOMATIC_BACKUP_KIND : 'manual-v1', ...(digest ? { business_digest: digest } : {}) };
              const createdAt = new Date().toISOString();
              try {
                const rows = await this.cloudRequest('data_backups', {
                  method: 'POST', query: 'select=id,created_at,backup_date,integrity', body: [{
                    owner_id: owner, backup_date: day, schema_version: this.dataSchemaVersion, payload,
                    record_counts: integrity.counts, integrity, created_at: createdAt
                  }], prefer: 'return=representation'
                });
                if (!Array.isArray(rows) || !rows[0]?.id || rows[0]?.integrity?.backup_request_id !== job.id)
                  throw new Error('雲端未回傳可驗證的備份紀錄');
                confirmed = rows[0];
              } catch (error) {
                if (!automatic || error.code !== '23505') throw error;
                const existing = await this.readBackupMetadataForWork(owner, {
                  backup_date: `eq.${day}`, 'integrity->>backup_kind': `eq.${AUTOMATIC_BACKUP_KIND}`
                });
                if (!existing) throw error;
                if (existing.integrity?.business_digest !== digest) return { deferUntil: this.nextBackupDayAt(day) };
                confirmed = existing;
              }
            }
            if (this.authUser?.id !== owner) return false;
            const createdAt = confirmed.created_at || new Date().toISOString();
            this.lastBackupAt = createdAt;
            this.lastCloudBackupAt = createdAt;
            try {
              localStorage.setItem('momo_last_backup_at', createdAt);
              localStorage.setItem('momo_last_cloud_backup_at', createdAt);
            } catch (_) {}
            this.backupStatus = 'ready';
            if (!silent) this.showToast('雲端備份已建立');
            try {
              if (this.authUser?.id === owner) {
                if (this.activeTab === 'safety') await this.fetchCloudBackupList({ silent: true, refreshSafety: false });
              }
            } catch (error) {
              console.warn('Cloud backup maintenance skipped:', error);
            }
            return true;
          } catch (error) {
            if (this.authUser?.id !== owner) return false;
            this.backupStatus = job.attempts >= 3 ? 'error' : 'retrying';
            this.recordRuntimeDiagnostic('backup', 'info', '雲端備份未完成，將另外重試', { attempt: job.attempts });
            if (!silent) this.showToast('雲端備份尚未完成，將自動重試；帳目同步不受影響。', 'warning', 8000);
            return false;
          } finally {
            this.cloudBackupActive = false;
          }
        },
        async handleBackupReminderAction() {
          if (this.cloudReady && this.authUser) {
            const current = this.readCloudBackupWork();
            if (!current?.attempts && !this.queueCloudBackup({ manual: true })) return;
            if (!this.canStartCloudBackup(this.authUser.id)) {
              this.showToast('備份已排程，等帳目同步完成或網路恢復後再執行', 'info');
              return;
            }
            await this.runQueuedCloudBackup({ now: true, silent: false });
            return;
          }
          this.exportBackup();
        },

        // --- Data Tools Actions ---
        downloadBackupFile(data, filename) {
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        },
        exportBackup() {
          const data = this.buildBackupData();
          const filename = `MOMO營運總部_備份_${new Date().toLocaleDateString('sv-SE')}.json`;
          this.downloadBackupFile(data, filename);
          const createdAt = new Date().toISOString();
          this.lastBackupAt = createdAt;
          this.backupStatus = 'ready';
          try {
            localStorage.setItem('momo_last_backup_at', createdAt);
            this.recordOperation('backup_export', '匯出正式備份', filename);
          } catch (_) {
            // A full local store must not prevent saving a file outside the app.
          }
          this.runDataSafetyCheck(false);
          this.showToast('已開始下載備份 JSON');
          this.showDataTools = false;
        },
        importBackup(event) {
          const file = event.target.files[0];
          if (!file) return;
          this.deviceRecoveryError = '';

          const reader = new FileReader();
          reader.onload = (e) => {
            try {
              const data = JSON.parse(String(e.target.result || '').replace(/^\uFEFF/, ''));
              const validation = this.validateDeviceBackup(data);
              const current = this.restoreCountSummary(this.backupComparableCounts());
              const restoring = this.restoreCountSummary(this.backupComparableCounts(validation.data));
              this.showConfirm(
                `${file.name}\n備份時間：${this.formatBackupTime(data.createdAt)}\n\n目前：${current}\n備份：${restoring}${validation.warnings.length ? '\n\n' + validation.warnings.slice(0, 4).join('\n') : ''}\n\n確認後才會保存本機的保護副本並還原。這不會用備份覆蓋雲端，也不是接收其他裝置的更新。`,
                () => this.applySelectedBackupFile(data),
                { moneyRows:this.restoreMoneyRows(validation.data), title: '預覽備份檔', subtitle: '尚未還原，請確認檔案內容', tone: 'warning', confirmLabel: '確認還原到本機' }
              );
            } catch (err) {
              this.deviceRecoveryError = `檢查備份檔：${err instanceof SyntaxError ? '這不是可讀取的 JSON 備份檔，請選擇從摸摸頭下載的備份。' : err.message || '無法驗證備份檔'}`;
              this.showToast(this.deviceRecoveryError, 'error', 8000);
            }
          };
          reader.onerror = () => {
            this.deviceRecoveryError = '讀取備份檔：請先下載到這台裝置，再重新選檔。';
            this.showToast(this.deviceRecoveryError, 'error', 8000);
          };
          reader.readAsText(file);
          this.showDataTools = false;
          // reset input
          event.target.value = '';
        },
        async applySelectedBackupFile(data) {
          const servicesIncluded = await this.restoreBackupOnThisDevice(data, 'json_import_restore');
          const pendingMessage = this.cloudRestorePending ? '備份已還原到本機；雲端同步已暫停' : null;
          this.showToast(
            pendingMessage || (servicesIncluded ? '備份還原成功' : '備份已還原；此備份不含價目表，已保留現有定價'),
            pendingMessage || !servicesIncluded ? 'warning' : 'success', 7000
          );
        },
        exportCSV(filtered=false) {
          const headers = ['日期', '顧客姓名', '性別', '服務項目', '服務分類', '金額(NT$)', '付款方式', '儲值收款方式', '現金金額(NT$)', '儲值扣款(NT$)', '預估分鐘', '預估每小時產值', '實際分鐘', '實際每小時產值'];
          const rows = (filtered ? this.filteredOrders : this.ledgerOrders).map(o => {
            const standardMinutes = this.getServiceMinutes(o.serviceName);
            const actualMinutes = this.getOrderActualMinutes(o);
            const amount = Number(o.amount) || 0;
            return [
              o.date,
              o.customerName,
              o.gender,
              o.serviceName,
              o.category || this.classifyCategory(o.serviceName),
              o.amount,
              o.paymentMethod,
              o.paymentMethod === '儲值進帳' ? this.getTopupChannel(o) : '',
              o.paymentMethod === '現金＋儲值扣款' ? this.getMixedCashAmount(o) : (o.paymentMethod === '現金' ? amount : 0),
              o.paymentMethod === '現金＋儲值扣款' ? this.getMixedPrepaidAmount(o) : (o.paymentMethod === '儲值扣款' ? amount : 0),
              standardMinutes || '',
              standardMinutes ? Math.round(amount / (standardMinutes / 60)) : '',
              actualMinutes || '',
              actualMinutes ? Math.round(amount / (actualMinutes / 60)) : ''
            ];
          });
          const dateStr = this.selectedMonth === 'All'
            ? `${this.selectedYear}-全年度`
            : `${this.selectedYear}-${this.selectedMonth}`;
          this.downloadCSV(`MOMO業績明細_${filtered && this.ordersCustomerHistoryId?'完整客史':dateStr}${filtered?'_篩選':''}.csv`, headers, rows);
          this.showToast(`已匯出業績 ${rows.length} 筆`);
          this.showDataTools = false;
        },
        exportCrmCSV() {
          const headers = ['顧客ID', '顧客姓名', '性別', '來訪次數', '累計消費', '平均客單', '最後來訪', '距今天數', '偏好服務', '儲值餘額', '回流狀態', '觀察層級', '觀察分數', '系統觀察原因', '近期客單趨勢', '到店間隔趨勢', '各服務週期', '價值分群', '建議週期(天)', '預估回流日', '染髮配方', '燙髮藥水', '髮況', '喜好', '注意事項','服務筆數'];
          const rows = this.crmList.map(c => {
            const f = this.crmFormulas[c.profileId] || {};
            const serviceSummary = c.serviceObservations.map(row => `${row.label}:${row.statusLabel}(上次${row.lastDate})`).join('；');
            return [c.profileId, c.name, c.gender, c.visitCount, c.totalSpent, c.avgTicket, c.lastDate, c.daysSinceLastVisit, c.primaryService, c.prepaidBalance, c.returnLabel, c.observationLabel, c.observationScore, c.observationReasons.join('；'), c.spendTrend.label, c.visitPaceTrend.label, serviceSummary, c.valueTierLabel, c.revisitDays, c.returnDueDate, f.color || '', f.perm || '', f.hair || '', f.preference || '', f.caution || '', c.count];
          });
          this.downloadCSV(`MOMO顧客CRM_${new Date().toLocaleDateString('sv-SE')}.csv`, headers, rows);
          this.showToast('CRM 顧客 CSV 已匯出');
          this.showDataTools = false;
        },
        exportExpensesCSV(filtered=false) {
          const headers = ['日期', '支出分類', '付款來源', '金額(NT$)', '備註'];
          const rows = (filtered ? this.filteredExpenses : this.periodExpenses).map(e => [e.date, e.category, MomoCore.normalizeExpensePaymentMethod(e.paymentMethod), e.amount, e.notes || '']);
          this.downloadCSV(`MOMO支出明細_${this.selectedYear}-${this.selectedMonth==='All'?'全年度':this.selectedMonth}${filtered?'_篩選':''}.csv`, headers, rows);
          this.showToast(`已匯出支出 ${rows.length} 筆`);
          this.showDataTools = false;
        },
        downloadCSV(filename, headers, rows) {
          const csvContent = '\uFEFF' + [headers, ...rows].map(row => row.map(MomoCore.escapeCsvCell).join(',')).join('\r\n');
          const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = filename;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
        },
        downloadSectionedCSV(filename, sections) {
          const lines = [];
          (sections || []).forEach((section, index) => {
            if (index > 0) lines.push([]);
            lines.push([section.title || '']);
            if (section.headers?.length) lines.push(section.headers);
            (section.rows || []).forEach(row => lines.push(row));
          });
          const csvContent = '\uFEFF' + lines.map(row => row.map(MomoCore.escapeCsvCell).join(',')).join('\r\n');
          const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = filename;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
        },

        // Helper presentation functions
        formatNumber(val) {
          return Math.round(Number(val) || 0).toLocaleString();
        },
        formatBytes(bytes) {
          const value = Number(bytes) || 0;
          if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
          if (value >= 1024) return `${Math.round(value / 1024)} KB`;
          return `${Math.round(value)} B`;
        },
        isOrderActive(order) {
          return MomoCore.isOrderActive(order);
        },
        getMixedCashAmount(order) {
          return MomoCore.getMixedCashAmount(order);
        },
        getMixedPrepaidAmount(order) {
          return MomoCore.getMixedPrepaidAmount(order);
        },
        getTopupChannel(order) {
          return MomoCore.getTopupChannel(order);
        },
        getWeekday(dateStr) {
          const days = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
          const d = new Date(dateStr + 'T00:00:00');
          return days[d.getDay()];
        },
        ledgerKindLabel(kind) {
          return ({ topup: '儲值進帳', debit: '服務扣款', adjustment: '帳務調整', reversal: '沖銷' })[kind] || '帳務異動';
        },
        getRankBg(idx) {
          switch (idx) {
            case 0: return 'bg-gradient-to-tr from-amber-400 to-yellow-300';
            case 1: return 'bg-gradient-to-tr from-slate-400 to-slate-300';
            case 2: return 'bg-gradient-to-tr from-amber-700 to-amber-600';
            default: return 'bg-slate-300';
          }
        }
      }
    });
    momoApp.config.errorHandler = (error, instance, info) => {
      try {
        const reporter = typeof instance?.recordRuntimeAnomaly === 'function' ? instance : instance?.$root;
        reporter?.recordRuntimeAnomaly('error', 'error', String(error?.message || error || 'Vue 畫面錯誤'), {
          errorName: error?.name || null,
          stack: String(error?.stack || '').slice(0, 1200),
          vueInfo: String(info || '').slice(0, 240),
          cause: 'vue_render',
          causeLabel: 'Vue 畫面運算或元件事件',
          dedupeKey: `vue:${String(error?.message || error).slice(0, 80)}`
        }, 60000);
      } catch (_) {}
      console.error('Vue runtime error:', error, info);
    };
    const momoVm = momoApp.mount('#app');
    if (['localhost', '127.0.0.1'].includes(window.location.hostname)) {
      window.__MOMO_QA_APP__ = momoVm;
    }
