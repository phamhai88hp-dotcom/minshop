import json,pathlib,urllib.request as u,urllib.error as e,time
origin="https://minshop.eng4kid.workers.dev"
data=json.loads(pathlib.Path("demo/ceramics-editorial.json").read_text())
def get(path):
    req=u.Request(origin+path,headers={"User-Agent":"Minshop-Editorial-QA/1.0","Cache-Control":"no-cache"})
    try:
        with u.urlopen(req,timeout=20) as r: return r.status,r.read().decode("utf-8",errors="replace")
    except e.HTTPError as ex: return ex.code,""
for i in range(1,4):
    code,body=get("/bai-viet")
    print("Editorial index HTTP",code,"heading present:","Câu chuyện về gốm" in body,flush=True)
    assert code==200 and "Câu chuyện về gốm" in body
    for a in data["articles"]:
        assert a["slug"] in body
        status,html=get("/pages/"+a["slug"])
        assert status==200 and a["title"] in html, "Article route failed: "+a["slug"]
    for model in data["models"]:
        for route in ["/products/","/api/products/"]:
            code,_=get(route+model["slug"])
            assert code==404, "Draft route "+route+model["slug"]+" HTTP "+str(code)
    assert "/bai-viet" in get("/sitemap.xml")[1]
    print("Editorial round",i,"PASS: index, 3 articles, sitemap, private concept products",flush=True)
