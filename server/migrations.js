import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

// V1 is the existing schema. Keep it immutable when adding later migrations.
const baseline=readFileSync(new URL('./schema.sql',import.meta.url),'utf8')
const receipts=`CREATE TABLE IF NOT EXISTS receipts(
  order_id CHAR(32) NOT NULL, trade_status VARCHAR(32) NOT NULL,
  received BIGINT NOT NULL, first_credit TINYINT NOT NULL, deliveries INT DEFAULT 1,
  PRIMARY KEY(order_id,trade_status), FOREIGN KEY(order_id) REFERENCES orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
const columns={
  codes:'email digest expires attempts',sessions:'digest email expires',
  admin_events:'id occurred actor action target detail',admin_grants:'digest expires factor',
  admin_totp:'email last_step failures retry_at',
  courses:'id slug title category intro price art status reason created reviewer reviewed live_slug',
  lessons:'course num title html',orders:'id email course amount state created paid provider_id',
  checkouts:'email product order_id qr valid_until lease_until',
  payment_checks:'order_id attempts next_at last_at result',
  payment_events:'id occurred order_id source gateway outcome prior_state final_state payment_time',
  refunds:'id order_id state reason note amount reviewer created updated attempts lease_until active_order'
}
const primary={
  codes:'email',sessions:'digest',admin_events:'id',admin_grants:'digest',admin_totp:'email',
  courses:'id',lessons:'course,num',orders:'id',checkouts:'email,product',
  payment_checks:'order_id',payment_events:'id',refunds:'id',receipts:'order_id,trade_status'
}
const indexes={ops01_buyer:'email,created',ops01_recent:'created',ops01_state:'state,created'}
const latest=2

export async function schema(conn,prefix,action){
  if(!/^(?:sandbox_|t[a-f0-9]{12}_)?$/.test(prefix)||!['migrate','verify','status','rollback'].includes(action))
    throw Error('无效的数据库操作')
  const query=async(sql,...values)=>(await conn.query(sql,values))[0]
  const [server]=await query('SELECT VERSION() AS mysql,DATABASE() AS db,@@max_allowed_packet AS packet')
  if(!/^(5\.7\.|8\.0\.|8\.4\.)/.test(server.mysql)||/MariaDB/i.test(server.mysql))
    throw Error('请使用 MySQL 5.7、8.0 或 8.4')
  if(server.packet<4*1024*1024)throw Error('max_allowed_packet 至少需要 4 MiB')
  const lock='zhiye:'+createHash('sha256').update(server.db.toLowerCase()+':'+prefix).digest('hex').slice(0,40)
  const history=prefix+'schema_migrations'
  const tables={...columns,...(prefix?{receipts:'order_id trade_status received first_credit deliveries'}:{})}
  const names=Object.keys(tables).map(name=>prefix+name)
  const metadata=async()=>query(`SELECT TABLE_NAME AS tbl,COLUMN_NAME AS col,COLLATION_NAME AS coll,
    EXTRA AS extra FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)`,names)
  const [held]=await query('SELECT GET_LOCK(?,30) AS acquired',lock)
  if(!held.acquired)throw Error('数据库升级锁等待超时')
  try{
    const [exists]=await query('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?',history)
    const versions=exists?await query('SELECT version FROM '+history+' ORDER BY version'):[]
    if(versions.some((r,i)=>r.version!==i+1||r.version>latest))throw Error('数据库版本不连续或高于应用版本')
    let version=versions.length
    if(action==='verify'&&version!==latest)throw Error('数据库尚未升级，请先运行 npm run db:migrate')
    if(action==='rollback'&&version!==2)throw Error('仅允许从 V2 回退至 V1，禁止删除基线表')
    let fields=await metadata()
    if(version===0&&action==='migrate'){
      // Old 5.7 tables may retain general_ci after a server upgrade. New foreign
      // keys must inherit their parent column collation, not the 8.0 default.
      for(const ddl of [...baseline.split(';'),...(prefix?[receipts]:[])]){
        if(!ddl.trim())continue
        // payment_events also joins orders even though it has no foreign key.
        const parent=ddl.includes('order_id CHAR')?'orders':ddl.includes('REFERENCES sessions')?'sessions':null
        const coll=parent&&fields.find(f=>f.tbl===prefix+parent&&f.col===primary[parent])?.coll
        if(coll&&!/^utf8mb4_\w+$/.test(coll))throw Error('关联列需要 utf8mb4')
        await query(ddl.replace(/(TABLE IF NOT EXISTS |REFERENCES )(\w+)/g,'$1'+prefix+'$2')+(coll?' COLLATE='+coll:''))
      }
      fields=await metadata()
    }
    const missing=[]
    for(const [table,list] of Object.entries(tables)){
      for(const name of list.split(' ')){
        const field=fields.find(f=>f.tbl===prefix+table&&f.col===name)
        if(!field||(['live_slug','active_order'].includes(name)&&!field.extra.includes('STORED GENERATED')))
          missing.push(table+'.'+name)
      }
    }
    const engines=await query('SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)',names)
    const keys=await query(`SELECT TABLE_NAME AS tbl, INDEX_NAME AS idx, NON_UNIQUE AS nonunique,
      GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols,MAX(SUB_PART) AS partial_len
      FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)
      GROUP BY TABLE_NAME,INDEX_NAME,NON_UNIQUE`,names)
    for(const [table,cols] of Object.entries({orders:'provider_id',courses:'live_slug',checkouts:'order_id',refunds:'active_order'})){
      if(!keys.some(k=>k.tbl===prefix+table&&!k.nonunique&&!k.partial_len&&k.cols===cols))missing.push(table+'.unique('+cols+')')
    }
    for(const table of Object.keys(tables)){
      if(!keys.some(k=>k.tbl===prefix+table&&k.idx==='PRIMARY'&&k.cols===primary[table]&&!k.partial_len))
        missing.push(table+'.primary('+primary[table]+')')
    }
    const orderCollation=fields.find(f=>f.tbl===prefix+'orders'&&f.col==='id')?.coll
    if(fields.some(f=>f.col==='order_id'&&f.coll!==orderCollation))missing.push('order_id 排序规则不一致')
    const absent=[]
    for(const [name,cols] of Object.entries(indexes)){
      const key=keys.find(k=>k.tbl===prefix+'orders'&&k.idx===name)
      if(!key)absent.push(name)
      else if(key.cols!==cols||!key.nonunique||key.partial_len)throw Error('索引定义不符 '+name)
    }
    const invalid=engines.some(t=>t.engine!=='InnoDB')||missing.length>0
    if(action==='status')return {...server,version,latest,missing,absent,ready:!invalid&&version===latest&&!absent.length}
    if(invalid)throw Error('请先核对 InnoDB 表及基线结构 '+missing.join(', '))
    if(!version){
      if(!exists)await query(`CREATE TABLE ${history}(version INT PRIMARY KEY,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`)
      await query('INSERT INTO '+history+' (version) VALUES(1)')
      version=1
    }
    // DDL implicitly commits. Inspect physical indexes on every run so that
    // interrupted upgrades and rollbacks can resume without replaying DDL.
    if(action==='rollback'){
      const drops=Object.keys(indexes).filter(k=>!absent.includes(k)).map(k=>'DROP INDEX '+k)
      if(drops.length)await query('ALTER TABLE '+prefix+'orders '+drops.join(', '))
      await query('DELETE FROM '+history+' WHERE version=2')
      version=1
    }else{
      if(absent.length){
        if(action==='verify')throw Error('缺失订单索引，请运行 npm run db:migrate')
        await query('ALTER TABLE '+prefix+'orders '+absent.map(k=>'ADD INDEX '+k+' ('+indexes[k]+')').join(', '))
      }
      if(version===1)await query('INSERT INTO '+history+' (version) VALUES(2)')
      version=2
    }
    return {...server,version,latest,ready:version===latest}
  }finally{await query('SELECT RELEASE_LOCK(?)',lock)}
}
