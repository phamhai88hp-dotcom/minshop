"""Activate the owner's credential once, then verify protected Admin routes."""
import base64, hashlib, http.cookiejar, json, os, re, secrets, sys, urllib.request as u, urllib.error as e, urllib.parse as p
pw=os.environ.get("OWNER_PASSWORD","")
if not pw: sys.exit("BLOCKED: MINSHOP_ADMIN_PASSWORD is missing or empty in this fresh run.")
if len(pw)<12: sys.exit("BLOCKED: MINSHOP_ADMIN_PASSWORD is shorter than 12 characters.")
print("Owner credential present and meets minimum length.",flush=True)
account=os.environ["CF_ACCOUNT"]; token=os.environ["CF_TOKEN"]
assert re.fullmatch(r"[a-fA-F0-9]{32}",account) and token
base="https://api.cloudflare.com/client/v4/accounts/"+account
def api(path,data=None):
    req=u.Request(base+path,data=None if data is None else json.dumps(data).encode(),headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"})
    try:
        with u.urlopen(req,timeout=30) as res: b=json.load(res)
    except e.HTTPError as ex: raise RuntimeError("Cloudflare API HTTP "+str(ex.code)) from None
    assert b["success"]
    return b["result"]
dbs=[d for d in api("/d1/database?name=minshop-db") if d["name"]=="minshop-db"]
assert len(dbs)==1
dbid=dbs[0]["uuid"]
assert any(b.get("name")=="DB" and (b.get("id") or b.get("database_id"))==dbid for b in api("/workers/scripts/minshop/settings")["bindings"])
path="/d1/database/"+dbid+"/query"
def q(sql,params=None): return api(path,{"sql":sql,"params":params or []})[0]["results"]
assert q("SELECT COUNT(*) AS n FROM settings WHERE key='demo_bootstrap_guard' AND value='nguyet-thu-v1'")[0]["n"]==1
assert q("SELECT COUNT(*) AS n FROM settings WHERE key='setup_complete' AND value='1'")[0]["n"]==1
if not q("SELECT value FROM settings WHERE key='demo_owner_password_set'"):
    salt=secrets.token_bytes(16)
    digest=hashlib.pbkdf2_hmac("sha256",pw.encode(),salt,100000,dklen=32)
    enc=lambda b:base64.b64encode(b).decode()
    hashed="pbkdf2$100000$"+enc(salt)+"$"+enc(digest)
    result=api(path,{"batch":[{"sql":"UPDATE settings SET value=?,updated_at=datetime('now') WHERE key='admin_password_hash'","params":[hashed]},{"sql":"INSERT INTO settings(key,value) VALUES ('demo_owner_password_set','1')","params":[]}]})
    assert all(r.get("success",True) for r in result)
    print("Owner credential initialized; no plaintext or hash printed.",flush=True)
else:
    print("Owner credential already initialized; no reset performed.",flush=True)
origin="https://minshop.eng4kid.workers.dev"
class NoRedirect(u.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
def opener():
    return u.build_opener(NoRedirect(),u.HTTPCookieProcessor(http.cookiejar.CookieJar()))
def req(op,route,data=None,origin_header=origin):
    headers={"User-Agent":"Minshop-Admin-QA/1.0"}
    if data is not None: headers.update({"Origin":origin_header,"Content-Type":"application/x-www-form-urlencoded"})
    r=u.Request(origin+route,data=None if data is None else p.urlencode(data).encode(),headers=headers)
    try:
        with op.open(r,timeout=25) as res: return res.status,res.headers,res.read()
    except e.HTTPError as ex: return ex.code,ex.headers,ex.read()
def route_ok(op,route,label,needle=None):
    status,h,body=req(op,route)
    assert status==200, f"{label}: HTTP {status}"
    if needle: assert needle in body.decode("utf-8",errors="replace"),f"{label}: expected content missing"
    return body.decode("utf-8",errors="replace")
anon=opener()
for route in ["/admin","/admin/products","/admin/settings","/admin/setup"]:
    status,h,_=req(anon,route)
    assert status in (302,303) and h.get("Location","").endswith("/admin/login"),"Anonymous admin gate failed"
status,_,_=req(anon,"/api/admin/products",{"name":"blocked"})
assert status==401,"Unauthenticated write gate failed"
status,_,body=req(anon,"/admin/login",{"password":secrets.token_urlsafe(30)})
assert status==200 and "Mật khẩu không đúng" in body.decode(),"Wrong password rejected incorrectly"
print("Anonymous UI/API and wrong-password gates PASS",flush=True)
routes=[("/admin","Tổng quan"),("/admin/products","Sản phẩm"),("/admin/categories","Danh mục"),("/admin/orders","Đơn hàng"),("/admin/customers","Khách hàng"),("/admin/pages","Trang nội dung"),("/admin/navigation","Menu"),("/admin/shipping","Vận chuyển"),("/admin/media","Thư viện ảnh"),("/admin/settings","Cài đặt"),("/admin/products/new",None),("/admin/categories/new",None),("/admin/pages/new",None)]
for rnd in range(1,4):
    op=opener()
    status,h,_=req(op,"/admin/login",{"password":pw})
    assert status==303 and h.get("Location","").endswith("/admin"),"Owner login failed; no credential reset"
    cookie=h.get("Set-Cookie","").lower()
    assert "admin_session=" in cookie and "httponly" in cookie and "secure" in cookie and "samesite=lax" in cookie
    html={}
    for route,label in routes: html[route]=route_ok(op,route,route,label)
    for root,pattern in [("/admin/products",r'/admin/products/prod_[a-z0-9]+/edit'),("/admin/categories",r'/admin/categories/cat_[a-z0-9]+/edit'),("/admin/pages",r'/admin/pages/page_[a-z0-9]+/edit'),("/admin/orders",r'/admin/orders/ord_[a-z0-9]+'),("/admin/customers",r'/admin/customers/[^"<>\s]+')]:
        links=sorted(set(re.findall(pattern,html[root])))
        if not links:
            print("No detail links available:",root,flush=True)
        for route in links[:20]: route_ok(op,route,root+" detail")
        print("Verified detail pages:",root,len(links[:20]),flush=True)
    status,h,body=req(op,"/admin/orders/export.csv")
    assert status==200 and "csv" in h.get("Content-Type","").lower() and len(body)>0
    status,_,_=req(op,"/api/admin/products",{"name":"blocked"},origin_header="https://invalid.example")
    assert status==403,"Cross-origin write gate failed"
    if os.environ.get("CHECK_CATEGORY_WRITES") == "1":
        slug="qa-category-"+secrets.token_hex(8)
        label="QA temporary category "+slug
        assert not q("SELECT public_id FROM categories WHERE slug=?",[slug])
        try:
            status,h,_=req(op,"/api/admin/categories",{"name":label,"slug":slug})
            assert status==303 and h.get("Location","").endswith("/admin/categories"),f"Category create HTTP {status}"
            rows=q("SELECT public_id,name FROM categories WHERE slug=?",[slug])
            assert len(rows)==1 and rows[0]["name"]==label
            cid=rows[0]["public_id"]
            status,h,_=req(op,"/api/admin/categories/"+cid,{"name":label+" edited","slug":slug})
            assert status==303 and h.get("Location","").endswith("/admin/categories"),f"Category edit HTTP {status}"
            assert q("SELECT name FROM categories WHERE slug=?",[slug])[0]["name"]==label+" edited"
            route_ok(op,"/categories/"+slug,"Updated category storefront",label+" edited")
            status,h,_=req(op,"/api/admin/categories/"+cid,{"name":label,"slug":slug,"parent_id":cid})
            assert status==303 and "error=" in h.get("Location",""),"Self-parent guard failed"
            print("Category create/edit/storefront/validation PASS",rnd,flush=True)
        finally:
            for row in q("SELECT public_id FROM categories WHERE slug=?",[slug]):
                status,h,_=req(op,"/api/admin/categories/"+row["public_id"],{"_action":"delete"})
                assert status==303 and h.get("Location","").endswith("/admin/categories"),f"Temporary category removal HTTP {status}"
            assert not q("SELECT public_id FROM categories WHERE slug=?",[slug])
            print("Temporary category cleanup verified",rnd,flush=True)
    if os.environ.get("CHECK_ARTICLE_WRITES") == "1":
        slug="bai-viet-qa-"+secrets.token_hex(8)
        title="Bài viết kiểm thử tạm thời "+slug
        assert not q("SELECT public_id FROM pages WHERE slug=?",[slug])
        try:
            status,h,_=req(op,"/api/admin/pages",{"title":title,"slug":slug.removeprefix("bai-viet-"),"content_type":"article"})
            assert status==303, f"Create article HTTP {status}"
            rows=q("SELECT public_id,published FROM pages WHERE slug=?",[slug])
            assert len(rows)==1 and rows[0]["published"]==0
            aid=rows[0]["public_id"]
            route_ok(op,"/admin/pages/"+aid+"/edit","Article editor")
            route_ok(op,"/admin/pages?type=article","Article admin filter",title)
            assert req(anon,"/pages/"+slug)[0]==404
            assert slug not in route_ok(anon,"/bai-viet","Public journal before publish")
            fields={"title":title,"slug":slug,"body_markdown":"**Nội dung kiểm thử tạm thời**","layout":"editorial"}
            status,h,_=req(op,"/api/admin/pages/"+aid,fields)
            assert status==303 and "saved=1" in h.get("Location","")
            assert req(anon,"/pages/"+slug)[0]==404
            status,_,body=req(op,"/api/admin/pages/preview",{"body_markdown":fields["body_markdown"],"layout":"editorial"})
            assert status==200 and "<strong>Nội dung kiểm thử tạm thời</strong>" in body.decode()
            status,h,_=req(op,"/api/admin/pages/"+aid,{**fields,"published":"1"})
            assert status==303 and "saved=1" in h.get("Location","")
            route_ok(anon,"/pages/"+slug,"Published QA article",title)
            assert slug in route_ok(anon,"/bai-viet","Journal after publish")
            status,h,_=req(op,"/api/admin/pages/"+aid,fields)
            assert status==303 and "saved=1" in h.get("Location","")
            assert req(anon,"/pages/"+slug)[0]==404
            assert slug not in route_ok(anon,"/bai-viet","Journal after unpublish")
            print("Article lifecycle round",rnd,"PASS: create, edit, preview, publish, index, unpublish",flush=True)
        finally:
            for row in q("SELECT public_id FROM pages WHERE slug=?",[slug]):
                status,h,_=req(op,"/api/admin/pages/"+row["public_id"],{"_action":"delete"})
                assert status==303, f"Temporary article removal HTTP {status}"
            assert not q("SELECT public_id FROM pages WHERE slug=?",[slug])
            print("Temporary article cleanup verified",rnd,flush=True)
    if os.environ.get("CHECK_INVENTORY_WRITES")=="1":
        import uuid
        slug="qa-inventory-"+secrets.token_hex(8)
        label="QA temporary inventory "+slug
        pid="prod_"+''.join(secrets.choice("0123456789abcdefghjkmnpqrstvwxyz") for _ in range(10))
        assert not q("SELECT id FROM products WHERE slug=?",[slug])
        try:
            q("INSERT INTO products(public_id,slug,name,price_cents,currency,stock,active) VALUES(?,?,?,123000,'vnd',0,0)",[pid,slug,label])
            assert req(anon,"/products/"+slug)[0]==404
            route_ok(op,"/admin/product-profiles?product="+pid,"SKU profile",label)
            route_ok(op,"/admin/inventory","Inventory",label)
            def stock(): return q("SELECT stock FROM products WHERE public_id=?",[pid])[0]["stock"]
            def cmd(operation,qty,expected,ok=True,**more):
                fields={"command_id":str(uuid.uuid4()),"item":pid,"operation":operation,"qty":str(qty),"note":"QA temporary",**more}
                status,h,_=req(op,"/api/admin/inventory",fields)
                assert status==303 and ("saved=" if ok else "error=") in h.get("Location",""),"Inventory command did not return expected result"
                assert stock()==expected
                return fields
            status,h,_=req(op,"/api/admin/product-profile",{"product_id":pid,"technique":"relief","height_mm":"250","mouth_mm":"80","body_mm":"160","cost_vnd":"100000","verified":"1","notes":"QA only"})
            assert status==303 and "saved=" in h.get("Location","")
            assert q("SELECT cost_vnd,verified FROM nt_profiles WHERE product_id=?",[pid])==[{"cost_vnd":100000,"verified":1}]
            first=cmd("receive",7,7)
            status,h,_=req(op,"/api/admin/inventory",first)
            assert status==303 and "saved=" in h.get("Location","") and stock()==7
            cmd("issue",2,5)
            cmd("issue",6,5,False)
            cmd("damage",1,4)
            cmd("return",1,5)
            cmd("external",1,5,False,channel="zalo",reference=slug)
            cmd("count",3,3)
            assert q("SELECT SUM(after_qty-before_qty) AS n FROM nt_stock_events WHERE item_id=?",[pid])[0]["n"]==3
            assert q("SELECT COUNT(*) AS n FROM nt_stock_commands WHERE item_id=?",[pid])[0]["n"]==5
            if os.environ.get("CHECK_PHYSICAL_COUNTS")=="1":
                assert not q("SELECT id FROM nt_physical_counts WHERE item_id=?",[pid])
                def snapshot(total,sale,ok=True,fields=None):
                    last=q("SELECT COALESCE(MAX(id),0) AS n FROM nt_physical_counts WHERE item_id=?",[pid])[0]["n"]
                    event=q("SELECT COALESCE(MAX(id),0) AS n FROM nt_stock_events WHERE item_id=?",[pid])[0]["n"]
                    fields=fields or {"command_id":str(uuid.uuid4()),"item":pid,"total":str(total),"sale":str(sale),"expected_sale":str(stock()),"expected_count":str(last),"expected_event":str(event),"note":"QA physical count"}
                    status,h,_=req(op,"/api/admin/inventory-count",fields)
                    assert status==303 and ("saved=" if ok else "error=") in h.get("Location","")
                    return fields
                first_count=snapshot(10,3)
                snapshot(10,3,fields=first_count)
                assert stock()==3 and q("SELECT total_qty,sale_qty FROM nt_physical_counts WHERE item_id=?",[pid])==[{"total_qty":10,"sale_qty":3}]
                snapshot(2,3,False)
                assert stock()==3
                cmd("issue",1,2)
                snapshot(9,2)
                assert stock()==2
                route_ok(op,"/admin/inventory","Stock table","Tồn tổng")
                print("Physical count live round",rnd,"PASS",flush=True)
                cmd("receive",1,3)
            cmd("issue",3,0)
            print("Inventory live round",rnd,"PASS: SKU profile, receive, replay, issue, insufficient stock, damage, return, inactive guard, count, reconciliation",flush=True)
        finally:
            # Cleanup only the disposable fixture, never any merchant SKU.
            row=q("SELECT id FROM products WHERE public_id=? AND slug=? AND active=0",[pid,slug])
            if row:
                q("DELETE FROM products WHERE public_id=? AND slug=? AND active=0",[pid,slug])
                if os.environ.get("CHECK_PHYSICAL_COUNTS")=="1": q("DELETE FROM nt_physical_counts WHERE item_id=?",[pid])
                q("DELETE FROM nt_profiles WHERE product_id=?",[pid])
                q("DELETE FROM nt_stock_commands WHERE item_id=?",[pid])
                q("DELETE FROM nt_stock_events WHERE item_id=?",[pid])
                q("DELETE FROM nt_skus WHERE item_id=?",[pid])
            assert not q("SELECT id FROM products WHERE public_id=?",[pid])
            print("Temporary inventory fixture cleanup verified",rnd,flush=True)
    status,h,_=req(op,"/admin/logout")
    assert status==303
    status,h,_=req(op,"/admin")
    assert status in (302,303) and h.get("Location","").endswith("/admin/login")
    print("Admin round",rnd,"PASS: login, 13 admin screens, available details, CSV, CSRF and logout",flush=True)
print("Admin live read-only verification complete.",flush=True)
