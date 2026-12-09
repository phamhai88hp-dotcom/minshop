"""Read-only online verification; cart state is isolated in an in-memory cookie jar."""
import json, pathlib, urllib.request, urllib.parse, urllib.error, http.cookiejar
origin="https://minshop.eng4kid.workers.dev"
expected={"d01":339000,"d02":339000,"d03":319000,"h21":289000,"h18":259000}
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl): return None
def get(opener,path,data=None,headers=None):
    req=urllib.request.Request(origin+path,data=data,headers={"User-Agent":"Minshop-Online-Verification/1.0",**(headers or {})})
    try:
        with opener.open(req,timeout=20) as r: return r.status,r.headers,r.read()
    except urllib.error.HTTPError as e: return e.code,e.headers,e.read()
def ok(opener,path):
    code,h,b=get(opener,path)
    assert code==200, f"{path}: HTTP {code}"
    return h,b
for round in range(1,4):
    op=urllib.request.build_opener(NoRedirect(),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    _,home=ok(op,"/")
    assert "Nguyệt Thư" in home.decode(), "Brand missing"
    _,raw=ok(op,"/api/products?limit=5")
    catalog=json.loads(raw)
    assert catalog["total"]==5 and len(catalog["products"])==5
    products={p["slug"]:p for p in catalog["products"]}
    assert set(products)==set(expected)
    for slug,price in expected.items():
        p=products[slug]
        assert p["price"]=={"amount":price,"cents":price,"currency":"VND"},f"{slug} price"
        assert "Kích thước:" in p["description"],f"{slug} description"
        _,page=ok(op,"/products/"+slug)
        assert p["name"] in page.decode().replace("&amp;","&")
        for i in range(1,4):
            rel=f"demo-nguyet-thu/{slug}-{i}.webp"
            assert rel.encode() in page,f"{slug} missing image reference"
            headers,img=ok(op,"/"+rel)
            assert headers.get("Content-Type","").startswith("image/webp")
            assert img==pathlib.Path("public",rel).read_bytes(),f"{rel} differs from repository"
    for path in ["/admin","/admin/setup"]:
        code,h,_=get(op,path)
        assert code in (302,303) and h.get("Location","").endswith("/admin/login"),f"{path} not locked: {code}"
    code,_,_=get(op,"/api/admin/products")
    assert code==401,f"Admin API returned {code}"
    _,login=ok(op,"/admin/login")
    assert b'type="password"' in login
    data=urllib.parse.urlencode({"_action":"add","product_id":products["d01"]["id"]}).encode()
    code,_,_=get(op,"/api/cart",data,{"Content-Type":"application/x-www-form-urlencoded","Origin":origin,"x-partial":"1"})
    assert code==204,f"Cart add returned {code}"
    _,raw=ok(op,"/partials/cart-count")
    assert json.loads(raw)["count"]==1
    _,cart=ok(op,"/cart")
    assert products["d01"]["name"] in cart.decode().replace("&amp;","&")
    # No payment or persistent order is submitted.
    print(f"Online round {round}: catalog, 5 details, 15 exact images, cart and admin gate PASS",flush=True)
