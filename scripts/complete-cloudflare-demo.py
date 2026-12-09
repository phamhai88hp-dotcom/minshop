import os,json,re,secrets,pathlib,urllib.request as u,urllib.error as e,urllib.parse as p,http.cookiejar
account=os.environ["CF_ACCOUNT"]; token=os.environ["CF_TOKEN"]
assert re.fullmatch(r"[a-fA-F0-9]{32}",account) and token
base="https://api.cloudflare.com/client/v4/accounts/"+account
def api(path,data=None,method=None,mime="application/json",raw=False):
    req=u.Request(base+path,data=data if isinstance(data,bytes) else json.dumps(data).encode() if data is not None else None,method=method,headers={"Authorization":"Bearer "+token,"Content-Type":mime})
    try:
        with u.urlopen(req,timeout=30) as res: body=res.read()
    except e.HTTPError as ex: raise RuntimeError("Cloudflare API HTTP "+str(ex.code)) from None
    if raw: return body
    b=json.loads(body); assert b["success"]; return b["result"]
dbs=[d for d in api("/d1/database?name=minshop-db") if d["name"]=="minshop-db"]
assert len(dbs)==1
db=dbs[0]["uuid"]
assert any(b.get("name")=="DB" and (b.get("id") or b.get("database_id"))==db for b in api("/workers/scripts/minshop/settings")["bindings"])
assert any(b.get("name")=="BUCKET" and b.get("bucket_name")=="minshop-images" for b in api("/workers/scripts/minshop/settings")["bindings"])
path="/d1/database/"+db+"/query"
def q(sql,params=[]): return api(path,{"sql":sql,"params":params})[0]["results"]
def batch(rows):
    assert all(r.get("success",True) for r in api(path,{"batch":[{"sql":s,"params":v} for s,v in rows]}))
def pid(prefix): return prefix+"_"+''.join(secrets.choice("0123456789abcdefghjkmnpqrstvwxyz") for _ in range(10))
assert q("SELECT COUNT(*) AS n FROM settings WHERE key='demo_bootstrap_guard' AND value='nguyet-thu-v1'")[0]["n"]==1
assert q("SELECT COUNT(*) AS n FROM products WHERE slug NOT IN ('d01','d02','d03','h21','h18')")[0]["n"]==0
assert q("SELECT COUNT(*) AS n FROM settings WHERE key='payment_provider' AND value='demo'")[0]["n"]==1
rows=[]
for f in sorted(pathlib.Path("public/demo-nguyet-thu").glob("*.webp")):
    assert re.fullmatch(r"(d01|d02|d03|h21|h18)-[123]\.webp",f.name)
    key="demo-nguyet-thu/"+f.name; data=f.read_bytes()
    endpoint="/r2/buckets/minshop-images/objects/"+key
    try: existing=api(endpoint,raw=True)
    except RuntimeError as ex:
        if str(ex)!="Cloudflare API HTTP 404": raise
        api(endpoint,data,method="PUT",mime="image/webp")
        existing=api(endpoint,raw=True)
    assert existing==data,"R2 object differs; refusing overwrite"
    rows.append(("INSERT OR IGNORE INTO media(image_key,original_name,mime_type,size_bytes,public_id) VALUES (?,?,?,?,?)",[key,f.name,"image/webp",len(data),pid("med")]))
assert len(rows)==15
batch(rows)
print("R2: 15 verified objects; media records added",flush=True)
pages=[
("gioi-thieu","Về Nguyệt Thư","Nguyệt Thư – Gốm & Decor là danh mục mẫu bình gốm trang trí. Khám phá hai bộ sưu tập hoa nổi và men đốm.\n\n[Khám phá sản phẩm](/products)\n\n**Lưu ý:** Website là bản trình diễn; ảnh AI, thông số và tồn kho mẫu không phải cam kết thương mại."),
("giao-hang","Giao hàng","**Chính sách mẫu, chưa áp dụng giao hàng thật.**\n\n- Tiêu chuẩn: 35.000 ₫.\n- Nhanh: 65.000 ₫.\n- Ngưỡng miễn phí: 1.000.000 ₫.\n\nPhạm vi thử nghiệm: Việt Nam. Chi phí thực tế cần được cửa hàng xác nhận."),
("doi-tra","Đổi trả & bảo quản","**Chính sách minh họa, chưa được chủ cửa hàng phê duyệt.**\n\nKiểm tra tình trạng gốm khi nhận, giữ bao bì và hình ảnh nếu phát hiện hư hỏng. Lau bằng khăn mềm, tránh sốc nhiệt và va đập. Không có giao dịch thật trên website demo."),
("lien-he","Liên hệ","Website thử nghiệm Nguyệt Thư – Gốm & Decor. Thông tin Facebook, Zalo và số điện thoại chính thức sẽ được bổ sung khi chủ cửa hàng xác nhận. Không gửi tiền hoặc thông tin cá nhân thật qua bản demo.")
]
batch([("INSERT OR IGNORE INTO pages(slug,title,body_markdown,published,public_id) VALUES (?,?,?,1,?)",[s,t,m,pid("page")]) for s,t,m in pages])
nav=[("header","catalog",None,"Sản phẩm",0),("header","category","hoa-noi","Hoa nổi",1),("header","category","men-dom","Men đốm",2),("header","page","gioi-thieu","Giới thiệu",3)]+[("footer","page",s,t,i) for i,(s,t,m) in enumerate(pages)]
for loc,kind,slug,label,pos in nav:
    target=None if slug is None else q("SELECT id FROM "+("categories" if kind=="category" else "pages")+" WHERE slug=?",[slug])[0]["id"]
    q("INSERT INTO menu_items(location,target_type,target_id,label,position,public_id) SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE location=? AND target_type=? AND target_id IS ?)",[loc,kind,target,label,pos,pid("nav"),loc,kind,target])
q("INSERT OR IGNORE INTO settings(key,value) VALUES ('announcement','BẢN DEMO – Không thu tiền thật'),('announcement_href','/pages/gioi-thieu')")
print("4 pages, 8 navigation items seeded; existing content preserved",flush=True)
origin="https://minshop.eng4kid.workers.dev"
op=u.build_opener(u.HTTPCookieProcessor(http.cookiejar.CookieJar()))
def get(path,data=None,ctype=None):
    headers={"User-Agent":"Minshop-Demo-Audit/1.0"}
    if ctype: headers.update({"Content-Type":ctype,"Origin":origin})
    req=u.Request(origin+path,data=data,headers=headers)
    try:
        with op.open(req,timeout=30) as res: return res.read(),res.url
    except e.HTTPError as ex: raise RuntimeError("Storefront HTTP "+str(ex.code)+" for "+path.split("?")[0].split("/otk_")[0]) from None
for i in range(1,4):
    for route,needle in [("/","BẢN DEMO"),("/categories/hoa-noi","D01"),("/categories/men-dom","H21"),("/search?q=D01","D01")]+[("/pages/"+s,t) for s,t,m in pages]:
        raw,_=get(route); assert needle in raw.decode().replace("&amp;","&"),"Missing content: "+route
    raw,_=get("/api/products?q=D01"); assert any(x["slug"]=="d01" for x in json.loads(raw)["products"])
    raw,_=get("/api/health"); assert json.loads(raw)["db"]=="ok"
    for route in ["/sitemap.xml","/robots.txt","/llms.txt"]: get(route)
    print("Extended online round",i,"PASS",flush=True)
# Only a single synthetic order; no real address, email delivery, or money.
# Claim marker before creating checkout: reruns won't create duplicates.
if not q("SELECT value FROM settings WHERE key='demo_live_order_test'"):
    q("INSERT INTO settings(key,value) VALUES ('demo_live_order_test','started')")
    before=q("SELECT stock FROM products WHERE slug='d01'")[0]["stock"]
    payload={"items":[{"slug":"d01","quantity":1}],"method":"demo","ship_to":{"email":"minshop-test@example.invalid","name":"DEMO - KIEM THU","line1":"Dia chi gia lap","city":"Hanoi","postal":"100000","country":"VN"}}
    raw,_=get("/api/checkout",json.dumps(payload).encode(),"application/json"); checkout=json.loads(raw)
    assert checkout["currency"]=="VND" and checkout["subtotal_cents"]==339000 and checkout["shipping_cents"]==35000 and checkout["total_cents"]==374000
    pay=p.urlsplit(checkout["checkout_url"]); assert pay.netloc==p.urlsplit(origin).netloc and pay.path.startswith("/pay/")
    get(pay.path)
    raw,url=get(pay.path,p.urlencode({"outcome":"approve","email":"minshop-test@example.invalid"}).encode(),"application/x-www-form-urlencoded")
    order=p.urlsplit(url).path; assert order.startswith("/order/")
    for i in range(3):
        raw,_=get(order+"/status"); status=json.loads(raw)
        assert status["status"]=="paid" and status["currency"]=="VND"
        assert q("SELECT stock FROM products WHERE slug='d01'")[0]["stock"]==before-1
    q("UPDATE settings SET value='passed' WHERE key='demo_live_order_test'")
    print("Live synthetic demo order paid: VND 374000; stock reduced once; order status verified 3 times",flush=True)
else:
    assert q("SELECT value FROM settings WHERE key='demo_live_order_test'")[0]["value"]=="passed","Prior test started but not verified; manual review required, no duplicate order"
