"""OneDrive personal app-folder bootstrap. No delete, overwrite or broad scopes.
Run with NT_MS_CLIENT_ID set to a registered public client supporting personal accounts.
"""
import os,json,time,urllib.request as u,urllib.parse as p,urllib.error as e
SCOPE="https://graph.microsoft.com/Files.ReadWrite.AppFolder"
AUTH="https://login.microsoftonline.com/consumers/oauth2/v2.0/"
GRAPH="https://graph.microsoft.com/v1.0"
FOLDERS=("01_Nhap_san_pham_moi","02_San_pham_that","03_Cho_kiem_duyet","04_Da_xu_ly","90_Demo","99_Loi_nhap_lieu")
def request(url,body=None,token=None,form=False):
    headers={"Accept":"application/json"}
    if token:headers["Authorization"]="Bearer "+token
    if body is not None:headers["Content-Type"]="application/x-www-form-urlencoded" if form else "application/json"
    req=u.Request(url,data=None if body is None else (p.urlencode(body) if form else json.dumps(body)).encode(),headers=headers)
    try:
        with u.urlopen(req,timeout=30) as r:return json.load(r)
    except e.HTTPError as ex:
        if form:return json.load(ex)
        raise RuntimeError("Graph HTTP "+str(ex.code)) from None
def authenticate(client):
    d=request(AUTH+"devicecode",{"client_id":client,"scope":SCOPE},form=True)
    if "device_code" not in d:raise RuntimeError("Device authorization unavailable")
    print(d["message"],flush=True)
    end=time.monotonic()+d["expires_in"];interval=d.get("interval",5)
    while time.monotonic()<end:
        time.sleep(interval)
        t=request(AUTH+"token",{"client_id":client,"grant_type":"urn:ietf:params:oauth:grant-type:device_code","device_code":d["device_code"]},form=True)
        if "access_token" in t:
            scopes={s.split("/")[-1] for s in t.get("scope","").split()}
            if scopes!={"Files.ReadWrite.AppFolder"}:raise RuntimeError("Unexpected permission")
            return t["access_token"]
        if t.get("error")=="slow_down":interval+=5
        elif t.get("error")!="authorization_pending":raise RuntimeError("Authorization declined or failed")
    raise RuntimeError("Authorization expired")
def bootstrap(token,call=request):
    root=call(GRAPH+"/me/drive/special/approot",token=token)
    root_id=root["id"]
    result={}
    for name in FOLDERS:
        url=GRAPH+"/me/drive/items/"+p.quote(root_id,safe="")+":/"+p.quote(name,safe="")
        try:item=call(url,token=token)
        except RuntimeError as ex:
            if str(ex)!="Graph HTTP 404":raise
            try:item=call(GRAPH+"/me/drive/items/"+p.quote(root_id,safe="")+"/children",{"name":name,"folder":{},"@microsoft.graph.conflictBehavior":"fail"},token=token)
            except RuntimeError as conflict:
                if str(conflict)!="Graph HTTP 409":raise
                item=call(url,token=token)
        if "folder" not in item or item.get("name")!=name:raise RuntimeError("Folder conflict: "+name)
        result[name]=item["id"]
    return result
if __name__=="__main__":
    folders=bootstrap(authenticate(os.environ["NT_MS_CLIENT_ID"]))
    print("Verified folders:",", ".join(folders))
