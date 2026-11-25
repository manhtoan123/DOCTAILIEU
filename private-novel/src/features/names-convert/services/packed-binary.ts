import {PACKED_FORMAT_VERSION,validatePackedData,type PackedIndexData,type PackedTable} from './packed-index';

const magic=0x4b504e54;
const headerWords=8;
const firstOffsetsLength=65537;
const maxByFirstLength=65536;
const tableBytes=(count:number,keys:number,values:number)=>
  4*(2*(count+1)+firstOffsetsLength+Math.ceil((keys+values)/2));

export function encodePackedIndex(data:PackedIndexData):ArrayBuffer {
  const dimensions=[data.base,data.normalized].flatMap(table=>[table.count,table.keyUnits.length,table.valueUnits.length]);
  const buffer=new ArrayBuffer(4*headerWords+tableBytes(dimensions[0],dimensions[1],dimensions[2])
    +tableBytes(dimensions[3],dimensions[4],dimensions[5])+2*maxByFirstLength);
  new Uint32Array(buffer,0,headerWords).set([magic,PACKED_FORMAT_VERSION,...dimensions]);
  const bytes=new Uint8Array(buffer);
  let offset=4*headerWords;
  for(const table of [data.base,data.normalized]){
    for(const array of [table.keyOffsets,table.valueOffsets,table.firstOffsets,table.keyUnits,table.valueUnits]){
      bytes.set(new Uint8Array(array.buffer,array.byteOffset,array.byteLength),offset);
      offset+=array.byteLength;
    }
    offset=4*Math.ceil(offset/4);
  }
  new Uint16Array(buffer,offset,maxByFirstLength).set(data.maxByFirst);
  return buffer;
}

export function decodePackedIndex(buffer:ArrayBuffer):PackedIndexData {
  const invalid=()=>new Error('Chỉ mục từ điển đóng gói không hợp lệ.');
  if(buffer.byteLength<4*headerWords)throw invalid();
  const [signature,version,count,keys,values,normalizedCount,normalizedKeys,normalizedValues]=new Uint32Array(buffer,0,headerWords);
  const baseBytes=tableBytes(count,keys,values);
  if(signature!==magic||version!==PACKED_FORMAT_VERSION||
    buffer.byteLength!==4*headerWords+baseBytes+tableBytes(normalizedCount,normalizedKeys,normalizedValues)+2*maxByFirstLength)throw invalid();
  function readTable(offset:number,count:number,keys:number,values:number):PackedTable {
    const keyOffsets=new Uint32Array(buffer,offset,count+1);
    const valueOffsets=new Uint32Array(buffer,offset+keyOffsets.byteLength,count+1);
    const firstOffsets=new Uint32Array(buffer,offset+keyOffsets.byteLength+valueOffsets.byteLength,firstOffsetsLength);
    const keyUnits=new Uint16Array(buffer,offset+keyOffsets.byteLength+valueOffsets.byteLength+firstOffsets.byteLength,keys);
    const valueUnits=new Uint16Array(buffer,keyUnits.byteOffset+keyUnits.byteLength,values);
    return {count,keyOffsets,valueOffsets,firstOffsets,keyUnits,valueUnits};
  }
  const data:PackedIndexData={
    version,
    base:readTable(4*headerWords,count,keys,values),
    normalized:readTable(4*headerWords+baseBytes,normalizedCount,normalizedKeys,normalizedValues),
    maxByFirst:new Uint16Array(buffer,buffer.byteLength-2*maxByFirstLength,maxByFirstLength),
  };
  if(!validatePackedData(data))throw invalid();
  return data;
}
