//! Deliberately small deterministic alternatives to the Lua libraries.
//! Loops in the Lua prelude run under the ordinary instruction hook.
use mlua::{Error, Lua, MultiValue, Result, Table, Value, chunk::ChunkMode};
use std::sync::{
    Arc,
    atomic::{AtomicU32, Ordering},
};

#[derive(Clone)]
pub(super) struct Work(Arc<AtomicU32>);
impl Work {
    pub fn new() -> Self {
        Self(Arc::new(AtomicU32::new(65536)))
    }
    pub fn reset(&self) {
        self.0.store(65536, Ordering::Relaxed)
    }
    fn charge(&self, n: usize) -> Result<()> {
        self.0
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |v| {
                v.checked_sub(n as u32)
            })
            .map(|_| ())
            .map_err(|_| Error::runtime("Helper work limit reached"))
    }
}
fn scalar(v: &Value) -> Result<String> {
    match v {
        Value::Integer(n) => Ok(n.to_string()),
        Value::Number(n) if n.is_finite() => Ok(n.to_string()),
        Value::Boolean(b) => Ok(b.to_string()),
        Value::String(s) if s.as_bytes().len() <= 4096 => Ok(s.to_str()?.to_string()),
        _ => Err(Error::runtime("Use a number, boolean or short string")),
    }
}
fn integer(v: &Value) -> Result<i64> {
    if let Value::Integer(n) = v {
        Ok(*n)
    } else {
        Err(Error::runtime("Expected an integer"))
    }
}
fn format(args: MultiValue, work: &Work) -> Result<String> {
    let mut args = args.into_iter();
    let Some(Value::String(fmt)) = args.next() else {
        return Err(Error::runtime("Expected format string"));
    };
    if fmt.as_bytes().len() > 1024 || args.len() > 32 {
        return Err(Error::runtime("Format limit reached"));
    }
    let fmt = fmt.to_str()?;
    let mut chars = fmt.chars().peekable();
    let mut out = String::new();
    while let Some(c) = chars.next() {
        if c != '%' {
            out.push(c);
            continue;
        }
        if chars.next_if_eq(&'%').is_some() {
            out.push('%');
            continue;
        }
        let zero = chars.next_if_eq(&'0').is_some();
        let mut width = 0usize;
        while let Some(d) = chars.next_if(char::is_ascii_digit) {
            width = width * 10 + d.to_digit(10).unwrap_or(0) as usize;
            if width > 256 {
                return Err(Error::runtime("Field width too large"));
            }
        }
        let v = args
            .next()
            .ok_or_else(|| Error::runtime("Missing format argument"))?;
        let mut field = match chars.next() {
            Some('s') => scalar(&v)?,
            Some('d' | 'i') => integer(&v)?.to_string(),
            Some('x') => format!("{:x}", integer(&v)?),
            Some('X') => format!("{:X}", integer(&v)?),
            _ => return Err(Error::runtime("Use %s, %d, %i, %x, %X or %%")),
        };
        if zero && field.starts_with('-') {
            out.push('-');
            field.remove(0);
            width = width.saturating_sub(1)
        }
        out.extend(std::iter::repeat_n(
            if zero { '0' } else { ' ' },
            width.saturating_sub(field.len()),
        ));
        out.push_str(&field);
        if out.len() > 4096 {
            return Err(Error::runtime("Formatted text too long"));
        }
    }
    if args.next().is_some() || out.len() > 4096 {
        return Err(Error::runtime("Invalid format length or arguments"));
    }
    work.charge(out.len() + 1)?;
    Ok(out)
}

pub(super) fn install(lua: &Lua, env: &Table, work: &Work) -> Result<()> {
    let math = lua.create_table()?;
    for key in ["min", "max", "abs", "clamp", "isqrt", "distance"] {
        math.set(
            key,
            lua.create_function(move |_, args: MultiValue| {
                if args.len() > 32 {
                    return Err(Error::runtime("Too many numeric arguments"));
                }
                let n = args.iter().map(integer).collect::<Result<Vec<_>>>()?;
                match (key, n.as_slice()) {
                    ("min", [_, ..]) => Ok(*n.iter().min().unwrap()),
                    ("max", [_, ..]) => Ok(*n.iter().max().unwrap()),
                    ("abs", [a]) => a
                        .checked_abs()
                        .ok_or_else(|| Error::runtime("Absolute value overflow")),
                    ("clamp", [v, a, b]) if a <= b => Ok(*v.clamp(a, b)),
                    ("isqrt", [v]) if *v >= 0 => Ok(v.isqrt()),
                    ("distance", [x, y, u, v])
                        if n.iter().all(|i| i.unsigned_abs() <= 1_000_000_000) =>
                    {
                        Ok(((x - u).pow(2) + (y - v).pow(2)).isqrt())
                    }
                    _ => Err(Error::runtime(
                        "Wrong argument count or range for integer math",
                    )),
                }
            })?,
        )?;
    }
    env.set("math", math)?;
    let charge = work.clone();
    env.set(
        "tostring",
        lua.create_function(move |_, v: Value| {
            let s = scalar(&v)?;
            charge.charge(s.len() + 1)?;
            Ok(s)
        })?,
    )?;
    let text = lua.create_table()?;
    let charge = work.clone();
    text.set(
        "format",
        lua.create_function(move |_, args| format(args, &charge))?,
    )?;
    text.set(
        "len",
        lua.create_function(|_, s: mlua::LuaString| Ok(s.as_bytes().len()))?,
    )?;
    let charge = work.clone();
    text.set(
        "sub",
        lua.create_function(move |lua, (s, a, b): (mlua::LuaString, i64, Option<i64>)| {
            let bytes = s.as_bytes();
            let n = bytes.len() as i64;
            let pos = |i: i64| if i < 0 { n + 1 + i } else { i };
            let start = pos(a).clamp(1, n + 1) - 1;
            let end = pos(b.unwrap_or(-1)).clamp(start, n);
            if end - start > 4096 {
                return Err(Error::runtime("Substring too long"));
            }
            charge.charge((end - start) as usize + 1)?;
            lua.create_string(&bytes[start as usize..end as usize])
        })?,
    )?;
    env.set("string", text)?;
    let charge = work.clone();
    env.set(
        "_ordered",
        lua.create_function(move |lua, t: Table| {
            let mut ints = vec![];
            let mut strings = vec![];
            for item in t.pairs::<Value, Value>() {
                if ints.len() + strings.len() >= 4096 {
                    return Err(Error::runtime("List too long"));
                }
                charge.charge(4)?;
                match item?.0 {
                    Value::Integer(i) => ints.push(i),
                    Value::String(s) if s.as_bytes().len() <= 256 => {
                        charge.charge(s.as_bytes().len())?;
                        strings.push(s.as_bytes().to_vec());
                    }
                    _ => return Err(Error::runtime("Expected integer or short string keys")),
                }
            }
            ints.sort_unstable();
            strings.sort_unstable();
            let keys = lua.create_sequence_from(ints)?;
            for s in strings {
                keys.raw_push(lua.create_string(s)?)?
            }
            Ok(keys)
        })?,
    )?;
    // Keep the list and any ordered keys in Lua upvalues, never in
    // long-lived Rust handles. A scan of a full roster fits the tick budget.
    let charge = work.clone();
    env.set(
        "_iter",
        lua.create_function(move |lua, (table, keys): (Table, Option<Table>)| {
            let charge = charge.clone();
            let mut index = 0i64;
            lua.create_function_mut(move |_, (t, order): (Table, Option<Table>)| {
                charge.charge(1)?;
                index += 1;
                if let Some(keys) = order {
                    let key: Value = keys.raw_get(index)?;
                    if key.is_nil() {
                        return Ok((Value::Nil, Value::Nil));
                    }
                    let value: Value = t.raw_get(key.clone())?;
                    return Ok((key, value));
                }
                let value: Value = t.raw_get(index)?;
                if value.is_nil() {
                    return Ok((Value::Nil, Value::Nil));
                }
                if index > 4096 {
                    return Err(Error::runtime("List too long"));
                }
                Ok((Value::Integer(index), value))
            })?
            .bind((table, keys))
        })?,
    )?;
    env.set(
        "_invalid",
        lua.create_function(|_, ()| {
            Err::<(), _>(Error::runtime(
                "Expected a bounded dense list and valid index",
            ))
        })?,
    )?;
    lua.load(PRELUDE)
        .set_name("@helpers")
        .set_mode(ChunkMode::Text)
        .set_environment(env.clone())
        .exec()
}

const PRELUDE: &str = r#"
local ordered, invalid, iter = _ordered, _invalid, _iter
_iter=nil
_ordered=nil
_invalid=nil
local function size(t)
    local k=ordered(t)
    for i=1,#k do if k[i]~=i then invalid() end end
    return #k
end
function pairs(t) return iter(t,ordered(t)) end
function ipairs(t) return iter(t) end
table={}
function table.insert(t,p,v)
    local n=size(t)
    if v==nil then v,p=p,n+1 end
    if n>=4096 or p<1 or p>n+1 or p%1~=0 or v==nil then invalid() end
    for i=n,p,-1 do t[i+1]=t[i] end
    t[p]=v
end
function table.remove(t,p)
    local n=size(t)
    p=p or n
    if n==0 then return nil end
    if p<1 or p>n or p%1~=0 then invalid() end
    local v=t[p]
    for i=p,n-1 do t[i]=t[i+1] end
    t[n]=nil
    return v
end
function table.concat(t,sep,a,b)
    local n=size(t)
    a,b,sep=a or 1,b or n,sep or ""
    if a<1 or b>n or a%1~=0 or b%1~=0 or #sep>1024 then invalid() end
    local out=""
    for i=a,b do
        if i>a then out=out..sep end
        out=out..tostring(t[i])
        if #out>4096 then invalid() end
    end
    return out
end
function table.sort(t,less)
    less=less or function(a,b) return a<b end
    local n=size(t)
    local buf,span={},1
    while span<n do
        for start=1,n,span*2 do
            local mid,finish=math.min(start+span,n+1),math.min(start+span*2,n+1)
            local a,b=start,mid
            for i=start,finish-1 do
                if a<mid and (b>=finish or not less(t[b],t[a])) then
                    buf[i]=t[a];a=a+1
                else buf[i]=t[b];b=b+1 end
            end
        end
        for i=1,n do t[i]=buf[i] end
        span=span*2
    end
end
min,max,abs,clamp,isqrt,distance=math.min,math.max,math.abs,math.clamp,math.isqrt,math.distance
insert,remove,concat,sort=table.insert,table.remove,table.concat,table.sort
format,sub,len=string.format,string.sub,string.len
"#;
